// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/iossign.js with a stand-in for the signing helper: a sealed run asked by the iPhone (this
// side only passes boxes), a run typed here (the code asked for, the state handed to the iPhone),
// the kept copy (only when switched on, gone when switched off), and what never leaves: the password.
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { IosSign, T, cleanState, stateFacts } = require('../iossign.js');

if (process.platform === 'win32') { console.log('iossign: skipped (needs a script as the helper)'); process.exit(0); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iossign-test-'));
const fake = path.join(dir, 'helper');
const UDID = '00008110-0002285C02BA801E';
const FUTURE = Date.now() + 300 * 86400000;
const UDID2 = '00008110-0002285C02BA802F';
const TWO_EXP = Math.floor(Date.now() / 1000) + 4 * 86400;
fs.writeFileSync(fake, `#!/usr/bin/env node
const rl = require('readline').createInterface({ input: process.stdin });
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const lines = []; let wait = null;
rl.on('line', (l) => { if (wait) { const w = wait; wait = null; w(JSON.parse(l)); } else lines.push(JSON.parse(l)); });
const next = () => new Promise((r) => (lines.length ? r(lines.shift()) : (wait = r)));
(async () => {
  const req = await next();
  if (req.op === 'info') out({ ev: 'info', twindeskId: 'io.github.alexfoxtm.twindesk.ios', anyIpa: false, anisette: 'https://a.example', version: '1' });
  else if (req.op === 'devices' && process.env.IOSSIGN_TWO) out({ ev: 'devices', devices: process.env.IOSSIGN_TWO === 'gone' ? [] : [{ udid: '${UDID}', name: 'An iPad', usb: false, ip: '1' }, { udid: '${UDID2}', name: 'An iPhone', usb: false, ip: '2' }] });
  else if (req.op === 'apps' && process.env.IOSSIGN_TWO) out({ ev: 'apps', apps: req.udid === '${UDID2}'
    ? [{ bundleId: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', name: 'TwinDesk', version: '3.0.0', expires: ${TWO_EXP} }, { bundleId: 'com.example.other', name: 'Other', version: '1.0', expires: ${TWO_EXP + 3600} }]
    : [{ bundleId: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', name: 'TwinDesk', version: '3.0.0', expires: ${TWO_EXP + 86400} }] });
  else if (req.op === 'devices') out({ ev: 'devices', devices: [{ udid: '${UDID}', name: 'An iPhone', usb: false, ip: '' }] });
  else if (req.op === 'apps') out({ ev: 'apps', apps: [{ bundleId: 'com.twindesk.ios', expires: 1 }, { bundleId: 'com.twindesk.ios.ABCDEF1234', expires: 1 }, { bundleId: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', name: 'TwinDesk', version: '3.0.0', team: 'ABCDEF1234', teamName: 'T', expires: ${Math.floor(Date.now() / 1000) + 5 * 86400} }] });
  else if (req.sealed) {
    out({ ev: 'key', pub: 'aGVscGVy' });
    const first = await next();
    if (!first.pub || !first.box) return out({ ev: 'error', kind: 'other', message: 'no box' });
    out({ ev: 'step', step: 'sign' });
    out({ ev: 'state', box: 'c2VhbGVk' });
    out({ ev: 'done', expires: 99, bundleId: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', device: 'An iPhone' });
  } else if (req.refresh_all) {
    out({ ev: 'step', step: 'profile' });
    for (const a of req.refresh_all) out({ ev: 'item', bundleId: a.bundle, status: 'profile' });
    out({ ev: 'item', bundleId: req.refresh_all[0].bundle, status: 'done', expires: 55, profileOnly: true });
    for (const a of req.refresh_all.slice(1)) out({ ev: 'item', bundleId: a.bundle, status: 'skip', kind: 'appids', message: 'No app ID left this week', until: 66 });
    out({ ev: 'state', state: req.state });
    out({ ev: 'done', all: true, done: 1, skipped: req.refresh_all.length - 1, failed: 0, expires: 55, device: 'An iPhone' });
  } else if (req.state && req.state.xcode_token && !req.password) {
    out({ ev: 'state', state: req.state });
    out({ ev: 'done', expires: 77 });
  } else {
    if (req.password !== 'hunter2 "x"') return out({ ev: 'error', kind: 'auth', code: -1, message: 'wrong' });
    out({ ev: 'need2fa', sms: false, numbers: [{ id: 1, number: '+1 ••13' }] });
    const a = await next();
    if (a.code !== '123456') return out({ ev: 'error', kind: 'auth', message: 'bad code' });
    out({ ev: 'state', state: { email: req.email, adsid: 'a', xcode_token: 'tok', xcode_token_expiry: '${FUTURE}' } });
    out({ ev: 'done', expires: 88 });
  }
  process.exit(0);
})();
`);
fs.chmodSync(fake, 0o755);

function rig(cfg0 = {}, extra = {}) {
  const link = new EventEmitter();
  link.sent = [];
  link.send = (m) => link.sent.push(m);
  link.current = { os: 'ios', deviceId: 'phone-1', pairId: 'pair-1', authed: true, name: 'An iPhone' };
  let cfg = { on: true, auto: false, ...cfg0 };
  let vault = '';
  let loads = 0;
  const sign = new IosSign({ link, bins: ['/nowhere', fake], cfg: () => cfg, setCfg: (p) => { cfg = { ...cfg, ...p }; }, vault: { load: () => { loads++; return vault; }, save: (s) => { vault = s; } }, ...extra });
  return { link, sign, vault: () => vault, loads: () => loads, cfg: () => cfg, of: (t) => link.sent.filter((m) => m.t === t) };
}
const until = async (what, fn) => {
  for (let i = 0; i < 400; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 10)); }
  assert.fail(`timed out: ${what}`);
};

(async () => {
  assert.strictEqual(cleanState({ a: 'b', c: 1 }), null);
  assert.deepStrictEqual(cleanState({ a: 'b' }), { a: 'b' });
  assert.strictEqual(stateFacts({ xcode_token: 't', xcode_token_expiry: '1' }).signedIn, false);

  // A helper left by a prior build would still download the original app.
  let r = rig({ on: false });
  r.sign._once = async () => ({ ev: 'info', anyIpa: true });
  r.sign._look = r.sign._release = () => {};
  r.sign.setCfg({ on: true });
  r.sign._boot();
  await new Promise(setImmediate);
  assert.strictEqual(r.sign.view.appleReady, false);
  r.sign.close();

  // What it finds
  r = rig();
  await until('the device and its apps', () => r.sign.view.apps.length === 1);
  assert.strictEqual(r.sign.view.udid, UDID);
  assert.strictEqual(r.sign.view.apps[0].twindesk, true);
  assert.strictEqual(r.sign.view.available, true);

  // A sealed run: boxes pass through, the state stays a box
  r.link.emit(T.START, {});
  await until('the key', () => r.of(T.KEY).length === 1);
  assert.strictEqual(r.of(T.KEY)[0].pub, 'aGVscGVy');
  r.link.emit(T.BOX, { pub: 'cGhvbmU=', box: 'Ym94' });
  await until('done', () => r.sign.view.last && r.sign.view.last.done);
  const evs = r.of(T.EV);
  assert.deepStrictEqual(evs.find((e) => e.ev === 'state'), { t: T.EV, ev: 'state', box: 'c2VhbGVk' });
  assert.strictEqual(evs.find((e) => e.ev === 'done').expires, 99);
  assert.strictEqual(r.vault(), '', 'a sealed run leaves nothing here');
  assert.strictEqual(r.sign.view.pending, false);
  // a second start while one runs is refused
  r.link.emit(T.START, {});
  r.link.emit(T.START, {});
  await until('busy', () => r.of(T.EV).some((e) => e.ev === 'error' && e.kind === 'busy'));
  r.sign.close();

  // Typed here: the code is asked for, the state waits for the iPhone's app, nothing is kept
  r = rig({ keep: false });
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  r.sign.signIn({ email: 'a@b.c', password: 'hunter2 "x"' });
  await until('the code is asked', () => r.sign.view.run && r.sign.view.run.need);
  assert.strictEqual(r.sign.view.run.need.what, 'code');
  r.sign.answer({ code: '123 456' });
  await until('done', () => r.sign.view.last && r.sign.view.last.done);
  assert.strictEqual(r.vault(), '', 'keep is off: nothing in the vault');
  assert.strictEqual(r.of(T.KEEP).length, 1, 'the iPhone is connected: it gets the state');
  assert.strictEqual(r.of(T.KEEP)[0].state.xcode_token, 'tok');
  assert.ok(!JSON.stringify(r.link.sent).includes('hunter2'), 'the password goes to nobody');
  assert.ok(!JSON.stringify(r.sign.view).includes('hunter2') && !JSON.stringify(r.sign.view).includes('tok'), 'nor into the window');
  r.sign.close();

  // A wrong password: said, and nothing made
  r = rig();
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  r.sign.signIn({ email: 'a@b.c', password: 'nope' });
  await until('the error', () => r.sign.view.last && r.sign.view.last.error);
  assert.strictEqual(r.sign.view.last.error.kind, 'auth');
  assert.strictEqual(r.of(T.KEEP).length, 0);
  r.sign.close();

  // Keep switched on: the copy is kept, refreshes without the iPhone, and goes when switched off
  r = rig({ keep: true });
  r.link.current = { os: 'mac', deviceId: 'x', authed: true }; // no iPhone app on the session
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  r.sign.signIn({ email: 'a@b.c', password: 'hunter2 "x"' });
  await until('the code is asked', () => r.sign.view.run && r.sign.view.run.need);
  r.sign.answer({ code: '123456' });
  await until('done', () => r.sign.view.last && r.sign.view.last.done);
  assert.ok(r.vault().includes('tok'), 'the copy is in the vault');
  assert.strictEqual(r.sign.view.kept.signedIn, true);
  assert.strictEqual(r.sign.view.pending, true, 'and still waits for the iPhone’s app');
  r.sign.refreshKept();
  await until('refreshed from the copy', () => r.sign.view.last && r.sign.view.last.done && r.sign.view.last.done.expires === 77);
  r.link.current = { os: 'ios', deviceId: 'phone-1', pairId: 'pair-1', authed: true };
  r.link.emit(T.STATE, { signedIn: false });
  assert.strictEqual(r.of(T.KEEP).length, 1, 'handed over once its app is there');
  r.sign.set({ keep: false });
  assert.strictEqual(r.vault(), '');
  assert.strictEqual(r.sign.view.kept, null);
  // a copy offered by the iPhone is refused while keep is off, taken while on
  r.link.emit(T.KEEP, { state: { xcode_token: 'p' } });
  assert.strictEqual(r.vault(), '');
  r.sign.set({ keep: true });
  r.link.emit(T.KEEP, { state: { xcode_token: 'p' } });
  assert.ok(r.vault().includes('"p"'));
  r.sign.close();

  // Time to refresh: the iPhone's app is asked, once
  r = rig({ auto: true, days: 6 });
  await until('the apps', () => r.sign.view.apps.length === 1);
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true });
  assert.strictEqual(r.of(T.WANT).length, 1);
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true });
  assert.strictEqual(r.of(T.WANT).length, 1);
  r.sign.close();

  // The vault (a Keychain prompt on a Mac) isn't read while Keep a copy is off, nor while it's all off
  r = rig({ on: false });
  await until('the helper', () => r.sign.view.available);
  assert.strictEqual(r.sign.view.keep, true, 'Keep a copy is on by default');
  assert.strictEqual(r.loads(), 0, 'but the vault isn’t read while it’s all off');
  r.sign.close();
  r = rig({ on: false, keep: false });
  await until('the helper', () => r.sign.view.available);
  void r.sign.view;
  assert.strictEqual(r.sign.view.devices.length, 0, 'off: no device is looked at');
  await new Promise((res) => setTimeout(res, 300));
  assert.strictEqual(r.sign.view.ready, false, 'off: the helper isn’t even run');
  r.sign.set({ on: true });
  await until('the device', () => r.sign.view.udid === UDID);
  assert.strictEqual(r.loads(), 0, 'the vault is never read with Keep a copy off');
  r.sign.close();

  // Ask first: the iPhone is told to show its notification
  r = rig({ auto: true, days: 6, how: 'ask' });
  await until('the apps', () => r.sign.view.apps.length === 1);
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true });
  assert.strictEqual(r.of(T.WANT)[0].ask, true);
  assert.ok(r.of(T.WANT)[0].expires > 0);
  r.sign.close();

  // Any offered certificate can be revoked when picked (another tool's after the window's warning); nothing else
  r = rig();
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  r.sign.run = { from: 'here', need: { what: 'cert', certs: [{ serial: 'A', ours: false }, { serial: 'T', ours: true }] }, proc: { stdin: { writable: true, write: (l) => { r.wrote = l; } } } };
  r.sign.answer({ revoke: ['A', 'X'] });
  assert.deepStrictEqual(JSON.parse(r.wrote), { revoke: ['A'] });
  r.sign.run = null;
  r.sign.close();

  // Not in a session, only near over Bluetooth: Refresh now invites it and asks once it's back
  const invited = [];
  r = rig({}, { near: { list: () => [{ id: 'phone-1', name: 'An iPhone', os: 'ios' }], invite: (id) => invited.push(id) } });
  r.link.current = null;
  await until('the helper', () => r.sign.view.available);
  assert.strictEqual(r.sign.view.near.length, 1);
  r.sign.refresh();
  assert.deepStrictEqual(invited, ['phone-1']);
  r.link.current = { os: 'ios', deviceId: 'phone-1', pairId: 'pair-1', authed: true, name: 'An iPhone' };
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true });
  assert.strictEqual(r.of(T.WANT)[0].now, true);
  r.sign.close();

  // TwinDesk's IPA: downloaded once and kept (save_ipa), then refreshed from the kept copy
  const cacheDir = path.join(dir, 'ipas');
  r = rig({ keep: true }, { cacheDir });
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  const reqs = [];
  r.sign._start = (run, req) => reqs.push(req);
  r.sign.kept[UDID] = { email: 'a@b.c', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  r.sign.refreshKept();
  assert.strictEqual(reqs[0].save_ipa, path.join(cacheDir, 'TwinDesk.ipa'));
  assert.ok(!reqs[0].twindesk_ipa && !reqs[0].ipa);
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(path.join(cacheDir, 'TwinDesk.ipa'), 'x');
  r.sign.refreshKept();
  assert.strictEqual(reqs[1].twindesk_ipa, path.join(cacheDir, 'TwinDesk.ipa'), 'refreshed from the kept IPA, not downloaded');
  assert.ok(!reqs[1].save_ipa && !reqs[1].ipa);
  r.sign.set({ cache: false });
  r.sign.refreshKept();
  assert.ok(!reqs[2].twindesk_ipa && !reqs[2].save_ipa, 'Store IPAs off: nothing kept');
  r.sign.close();

  // Refresh of an installed TwinDesk: profiles only (the helper reinstalls when it can't)
  r = rig({ keep: true }, { cacheDir });
  await until('the apps', () => r.sign.view.apps.length === 1);
  const reqs2 = [];
  r.sign._start = (run, req) => reqs2.push(req);
  r.sign.kept[UDID] = { email: 'a@b.c', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  r.sign.refreshKept();
  assert.strictEqual(reqs2[0].profile_only, 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234');
  // Another app without its IPA: refreshed with new profiles only, no download, no TwinDesk
  r.sign.info.anyIpa = true;
  r.sign.apps[UDID].push({ bundleId: 'com.example.App', name: 'App', expires: 1, twindesk: false });
  r.sign.refreshApp('com.example.App');
  assert.strictEqual(reqs2[1].profile_only, 'com.example.App');
  assert.ok(reqs2[1].no_ipa === true && !reqs2[1].ipa && !reqs2[1].twindesk_ipa && !reqs2[1].save_ipa);
  r.sign.refreshApp('com.not.there');
  assert.strictEqual(reqs2.length, 2, 'only an app that is on the device');
  const manual = path.join(dir, 'third-party.ipa');
  fs.writeFileSync(manual, 'fixture');
  r.sign.setIpa(manual);
  r.sign.refreshKept();
  assert.strictEqual(reqs2[2].ipa, fs.realpathSync(manual));
  r.sign.close();

  // Refresh all: one run for every app (TwinDesk with its IPA, others with theirs when kept)
  r = rig({ keep: true }, { cacheDir });
  await until('the apps', () => r.sign.view.apps.length === 1);
  r.sign.info.anyIpa = true;
  r.sign.apps[UDID].push({ bundleId: 'com.example.Kept', name: 'Kept', expires: 1, twindesk: false }, { bundleId: 'com.example.Bare', name: 'Bare', expires: 1, twindesk: false });
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(path.join(cacheDir, 'com.example.Kept.ipa'), 'x');
  const reqs3 = [];
  const start0 = r.sign._start.bind(r.sign);
  r.sign._start = (run, req) => reqs3.push({ run, req });
  r.sign.kept[UDID] = { email: 'a@b.c', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  r.sign.setCfg({ keptFacts: { [UDID]: stateFacts(r.sign.kept[UDID]) } });
  r.sign.refreshAll();
  assert.strictEqual(reqs3.length, 1, 'one run, not one per app');
  assert.deepStrictEqual(reqs3[0].req.refresh_all, [
    { bundle: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', twindesk: true },
    { bundle: 'com.example.Kept', ipa: path.join(cacheDir, 'com.example.Kept.ipa') },
    { bundle: 'com.example.Bare' },
  ]);
  assert.ok(!reqs3[0].req.profile_only && !reqs3[0].req.ipa);
  // Without other-IPA installs: TwinDesk only
  r.sign.info.anyIpa = false;
  r.sign.refreshAll();
  assert.deepStrictEqual(reqs3[1].req.refresh_all.map((a) => a.bundle), ['io.github.alexfoxtm.twindesk.ios.ABCDEF1234']);
  r.sign.info.anyIpa = true;
  // The run itself, with the stand-in helper: each app's progress, then how it all went
  r.sign._start = start0;
  r.sign.refreshAll();
  await until('the run', () => r.sign.last && r.sign.last.done);
  assert.strictEqual(r.sign.last.done.all, true);
  assert.strictEqual(r.sign.last.done.skipped, 2);
  assert.deepStrictEqual(r.sign.last.items.map((x) => x.status), ['done', 'skip', 'skip']);
  assert.strictEqual(r.sign.last.items[1].kind, 'appids');
  assert.strictEqual(r.sign.last.items[1].until, 66);
  assert.strictEqual(r.sign.last.items[0].profileOnly, true);
  r.sign.close();

  // Refresh all through the iPhone: asked (now), and its sign.start {all} becomes one refresh_all run
  r = rig({}, { cacheDir });
  await until('the apps', () => r.sign.view.apps.length === 1);
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true });
  r.sign.refreshAll();
  assert.deepStrictEqual([r.of(T.WANT)[0].now, r.of(T.WANT)[0].all], [true, true]);
  const reqs4 = [];
  r.sign._start = (run, req) => reqs4.push({ run, req });
  await r.sign._phoneStart({ all: true });
  assert.strictEqual(reqs4[0].run.from, 'phone');
  assert.strictEqual(reqs4[0].req.sealed, true);
  assert.deepStrictEqual(reqs4[0].req.refresh_all.map((a) => a.bundle), ['io.github.alexfoxtm.twindesk.ios.ABCDEF1234']);
  r.sign.close();

  // Automatic refresh with several apps due: one Refresh all
  r = rig({ keep: true, auto: true, days: 6 }, { cacheDir });
  await until('the apps', () => r.sign.view.apps.length === 1);
  const reqs5 = [];
  r.sign._start = (run, req) => reqs5.push(req);
  r.sign.info.anyIpa = true;
  r.sign.apps[UDID].push({ bundleId: 'com.example.Kept', name: 'Kept', expires: Math.floor(Date.now() / 1000) + 86400, twindesk: false });
  r.sign.kept[UDID] = { email: 'a@b.c', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  r.sign.setCfg({ keptFacts: { [UDID]: stateFacts(r.sign.kept[UDID]) } });
  r.sign._auto();
  assert.strictEqual(reqs5.length, 1);
  assert.strictEqual(reqs5[0].refresh_all.length, 2);
  r.sign.close();

  // Automatic refresh with one app due and others here: still one Refresh all (every app's profile)
  r = rig({ keep: true, auto: true, days: 3 }, { cacheDir });
  await until('the apps', () => r.sign.view.apps.length === 1);
  const reqs6 = [];
  r.sign._start = (run, req) => reqs6.push(req);
  r.sign.info.anyIpa = true;
  r.sign.apps[UDID][0].expires = Math.floor(Date.now() / 1000) + 20 * 86400; // TwinDesk: weeks left
  r.sign.apps[UDID].push({ bundleId: 'com.example.Due', name: 'Due', expires: Math.floor(Date.now() / 1000) + 86400, twindesk: false });
  r.sign.kept[UDID] = { email: 'a@b.c', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  r.sign.setCfg({ keptFacts: { [UDID]: stateFacts(r.sign.kept[UDID]) } });
  r.sign._auto();
  assert.strictEqual(reqs6.length, 1);
  assert.deepStrictEqual(reqs6[0].refresh_all.map((a) => a.bundle).sort(), ['com.example.Due', 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234']);
  r.sign._auto();
  assert.strictEqual(reqs6.length, 1, 'not again until the retry time');
  // TwinDesk only: just the due app, no Refresh all
  r.sign.tried.clear();
  r.sign.setCfg({ which: 'twindesk' });
  r.sign._auto();
  assert.strictEqual(reqs6.length, 1, 'the due app isn’t TwinDesk: nothing');
  r.sign.close();

  // Through the iPhone: the want asks for all
  r = rig({ auto: true, days: 3 }, { cacheDir });
  await until('the apps', () => r.sign.view.apps.length === 1);
  r.sign.info.anyIpa = true;
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true });
  r.sign.apps[UDID].push({ bundleId: 'com.example.Due', name: 'Due', expires: Math.floor(Date.now() / 1000) + 86400, twindesk: false });
  r.sign.tried.clear();
  r.sign._auto();
  assert.strictEqual(r.of(T.WANT).pop().all, true);
  r.sign.close();

  // Install with the saved session: no Apple ID or password typed
  r = rig({ keep: true }, { cacheDir });
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  assert.strictEqual(r.sign.view.saved, null, 'nothing saved: typed only');
  const reqs7 = [];
  r.sign._start = (run, req) => reqs7.push({ run, req });
  r.sign.act({ a: 'installSaved' });
  assert.strictEqual(reqs7.length, 0);
  assert.match(r.sign.last.error.message, /No saved session/);
  // another device's copy on this computer: offered, and used for this device
  const SAVED_OTHER = '00008110-000000000000AAAA';
  r.sign.kept[SAVED_OTHER] = { email: 'x@y.z', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  r.sign.setCfg({ keptFacts: { [SAVED_OTHER]: stateFacts(r.sign.kept[SAVED_OTHER]) } });
  assert.deepStrictEqual(r.sign.view.saved, { udid: SAVED_OTHER, email: 'x@y.z', other: true });
  // No shown binding: never choose a saved copy, even one that is offered.
  r.sign.act({ a: 'installSaved' });
  assert.strictEqual(reqs7.length, 0, 'no shown binding: no saved copy');
  assert.match(r.sign.last.error.message, /No saved session/);
  // A binding for another target is refused before the install, and the chosen IPA stays.
  r.sign.ipa = 'Chosen.ipa';
  r.sign.act({ a: 'installSaved', saved: { for: UDID2, udid: SAVED_OTHER, email: 'x@y.z' } });
  assert.strictEqual(reqs7.length, 0, 'another target: refused');
  assert.strictEqual(r.sign.ipa, 'Chosen.ipa', 'the IPA is left for the device it was chosen on');
  r.sign.ipa = '';
  const shownOther = { for: UDID, udid: SAVED_OTHER, email: 'x@y.z' };
  r.sign.act({ a: 'installSaved', saved: shownOther });
  assert.strictEqual(reqs7.length, 1);
  assert.strictEqual(reqs7[0].req.udid, UDID);
  assert.strictEqual(reqs7[0].req.state.email, 'x@y.z');
  assert.strictEqual(reqs7[0].req.password, undefined);
  assert.strictEqual(reqs7[0].run.from, 'here');
  // its own copy comes first; an expired one isn't offered
  r.sign.kept[UDID] = { email: 'a@b.c', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  r.sign.setCfg({ keptFacts: { [SAVED_OTHER]: stateFacts(r.sign.kept[SAVED_OTHER]), [UDID]: stateFacts(r.sign.kept[UDID]) } });
  assert.deepStrictEqual(r.sign.view.saved, { udid: UDID, email: 'a@b.c', other: false });
  const shownOwn = { for: UDID, udid: UDID, email: 'a@b.c' };
  // The same device with a changed account is refused, not used because its UDID matches.
  r.sign.setCfg({ keptFacts: { [UDID]: { email: 'z@y.x', signedIn: true, until: Date.now() + 25 * 3600 * 1000 } } });
  r.sign.act({ a: 'installSaved', saved: shownOwn });
  assert.strictEqual(reqs7.length, 1, 'same source, another email: refused');
  assert.match(r.sign.last.error.message, /No saved session for the Apple ID shown/);
  r.sign.setCfg({ keptFacts: { [SAVED_OTHER]: { email: 'x@y.z', signedIn: true, until: Date.now() - 1000 } } });
  assert.strictEqual(r.sign.view.saved, null);
  // Under a day left: the helper would insist on a password, so it isn't offered as a saved session.
  r.sign.setCfg({ keptFacts: { [SAVED_OTHER]: { email: 'x@y.z', signedIn: true, until: Date.now() + 3600 * 1000 } } });
  assert.strictEqual(r.sign.view.saved, null, 'a session with under a day left is not offered');
  r.sign.setCfg({ keptFacts: { [SAVED_OTHER]: { email: 'x@y.z', signedIn: true, until: Date.now() + 25 * 3600 * 1000 } } });
  assert.deepStrictEqual(r.sign.view.saved, { udid: SAVED_OTHER, email: 'x@y.z', other: true }, 'more than a day left: offered');
  // No expiry known (a copy kept before the facts were): still offered, the helper decides from the state.
  r.sign.setCfg({ keptFacts: { [SAVED_OTHER]: { email: 'x@y.z', signedIn: true, until: 0 } } });
  assert.deepStrictEqual(r.sign.view.saved, { udid: SAVED_OTHER, email: 'x@y.z', other: true }, 'no expiry known: still offered');
  // Across the cutoff: the card was shown with this device's own session, which then crossed the
  // 24-hour margin before the click. Another device's copy may stand in only for the same Apple ID,
  // never another account and never an unknown identity.
  r.sign.kept[UDID] = { email: 'a@b.c', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  const facts = (own, other) => r.sign.setCfg({ keptFacts: { [UDID]: own, [SAVED_OTHER]: other } });
  facts({ email: 'a@b.c', signedIn: true, until: Date.now() + 25 * 3600 * 1000 },
    { email: 'x@y.z', signedIn: true, until: Date.now() + 25 * 3600 * 1000 });
  assert.deepStrictEqual(r.sign.view.saved, { udid: UDID, email: 'a@b.c', other: false }, 'shown with its own session');
  const shownOwnCut = { for: UDID, udid: UDID, email: 'a@b.c' };
  facts({ email: 'a@b.c', signedIn: true, until: Date.now() + 3600 * 1000 },
    { email: 'x@y.z', signedIn: true, until: Date.now() + 25 * 3600 * 1000 });
  assert.strictEqual(r.sign.view.saved, null, 'crossed the margin: another account is not offered');
  const nSaved = reqs7.length;
  r.sign.act({ a: 'installSaved', saved: shownOwnCut });
  assert.strictEqual(reqs7.length, nSaved, 'installSaved refuses instead of signing another account');
  assert.match(r.sign.last.error.message, /No saved session/);
  r.sign.kept[SAVED_OTHER] = { email: 'A@B.c', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  facts({ email: 'a@b.c', signedIn: true, until: Date.now() + 3600 * 1000 },
    { email: 'A@B.c', signedIn: true, until: Date.now() + 25 * 3600 * 1000 });
  assert.deepStrictEqual(r.sign.view.saved, { udid: SAVED_OTHER, email: 'A@B.c', other: true }, 'the same Apple ID is still offered');
  r.sign.act({ a: 'installSaved', saved: shownOwnCut });
  assert.strictEqual(reqs7.length, nSaved + 1);
  assert.strictEqual(reqs7.at(-1).req.state.email, 'A@B.c');
  facts({ email: '', signedIn: true, until: Date.now() + 3600 * 1000 },
    { email: 'a@b.c', signedIn: true, until: Date.now() + 25 * 3600 * 1000 });
  assert.strictEqual(r.sign.view.saved, null, 'own identity unknown: no substitution');
  facts({ email: 'a@b.c', signedIn: true, until: Date.now() + 3600 * 1000 },
    { email: '', signedIn: true, until: Date.now() + 25 * 3600 * 1000 });
  assert.strictEqual(r.sign.view.saved, null, 'the other identity unknown: no substitution');
  // The clock crossing the margin between the page and the click. The page showed B; a later read
  // would be C with another Apple ID. The click carries what was shown, so it is refused.
  const SAVED_C = '00008110-000000000000CCCC';
  const realNow = Date.now;
  let clock = 1_800_000_000_000;
  Date.now = () => clock;
  try {
    const H = 3600 * 1000;
    r.sign.kept[SAVED_C] = { email: 'c@d.e', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
    r.sign.setCfg({ keptFacts: {
      [SAVED_OTHER]: { email: 'x@y.z', signedIn: true, until: clock + 25 * H },
      [SAVED_C]: { email: 'c@d.e', signedIn: true, until: clock + 48 * H } } });
    const shown = { for: UDID, udid: r.sign.view.saved.udid, email: r.sign.view.saved.email };
    assert.deepStrictEqual(r.sign.view.saved, { udid: SAVED_OTHER, email: 'x@y.z', other: true }, 'shown with B');
    clock += 2 * H; // B crosses the margin; C is now the only usable copy
    assert.deepStrictEqual(r.sign.view.saved, { udid: SAVED_C, email: 'c@d.e', other: true }, 'now C, another account');
    const nShown = reqs7.length;
    r.sign.act({ a: 'installSaved', saved: shown });
    assert.strictEqual(reqs7.length, nShown, 'a changed account is refused');
    assert.match(r.sign.last.error.message, /No saved session for the Apple ID shown/);
    r.sign.setCfg({ keptFacts: {
      [SAVED_OTHER]: { email: 'x@y.z', signedIn: true, until: clock + H },
      [SAVED_C]: { email: 'X@Y.Z', signedIn: true, until: clock + 25 * H } } });
    r.sign.kept[SAVED_C] = { ...r.sign.kept[SAVED_C], email: 'X@Y.Z' };
    r.sign.act({ a: 'installSaved', saved: shown });
    assert.strictEqual(reqs7.length, nShown + 1, 'the same Apple ID from the new device is still used');
    assert.strictEqual(reqs7.at(-1).req.state.email, 'X@Y.Z');
  } finally { Date.now = realNow; }
  // One read per view: a second read could cross the margin and leave the page half of each
  // session (or throw on a later null).
  const realSaved = r.sign._saved;
  let reads = 0;
  r.sign._saved = () => (++reads === 1 ? { udid: UDID, email: 'a@b.c' } : null);
  try { assert.deepStrictEqual(r.sign.view.saved, { udid: UDID, email: 'a@b.c', other: false }); }
  finally { delete r.sign._saved; }
  assert.strictEqual(reads, 1, 'the view reads the saved session once');
  assert.strictEqual(r.sign._saved, realSaved);
  // Keep a copy off: never offered
  r.sign.setCfg({ keep: false, keptFacts: { [UDID]: stateFacts(r.sign.kept[UDID]) } });
  assert.strictEqual(r.sign.view.saved, null);
  r.sign.close();

  // The vault is opened only to use or change the copy: the window reads the facts from the settings
  r = rig({ keep: true });
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  r.link.emit(T.KEEP, { state: { email: 'a@b.c', xcode_token: 'p', xcode_token_expiry: String(FUTURE) } });
  const saved = r.vault();
  assert.ok(saved.includes('"p"'));
  const later = rig({ ...r.cfg() });
  await until('the device', () => later.sign.view.udid === UDID && later.sign.view.available);
  assert.strictEqual(later.sign.view.kept.signedIn, true);
  assert.strictEqual(later.sign.view.kept.email, 'a@b.c');
  later.link.emit(T.KEEP, { state: { email: 'a@b.c', xcode_token: 'p', xcode_token_expiry: String(FUTURE) } });
  assert.strictEqual(later.loads(), 0, 'the same copy again: the vault isn’t opened');
  r.sign.close();
  later.sign.close();

  // ---- pinned updates: one exact release, one binding, one promise ----
  const OTHER = '00008110-0002285C02BA0002';
  const pinnedRig = async (cfg0 = {}) => {
    const p = rig({ keep: true, auto: true, update: true, days: 6, ...cfg0 });
    await until('the device', () => p.sign.view.udid === UDID && p.sign.view.available);
    p.sign.info.updatePin = 1;
    p.sign.latest = '3.3.5-169';
    p.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true, updateV: 1 });
    return p;
  };

  // A negotiated want carries the opaque target and one-shot request; the exact tag reaches the helper
  r = await pinnedRig();
  const runs = [];
  r.sign._start = (run, req) => runs.push({ run, req });
  r.sign._want({ update: r.sign.latest });
  let want = r.of(T.WANT).pop();
  assert.deepStrictEqual([want.updateV, typeof want.updateTarget, typeof want.updateRequest], [1, 'string', 'string']);
  assert.ok(!JSON.stringify(want).includes(UDID), 'the target is opaque, not a device id');
  // The same unchanged want echoes the same strings
  r.sign._want({ update: r.sign.latest });
  let echo = r.of(T.WANT).pop();
  assert.deepStrictEqual([echo.updateTarget, echo.updateRequest], [want.updateTarget, want.updateRequest]);
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5-169', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  assert.strictEqual(runs.length, 1);
  assert.strictEqual(runs[0].req.update_tag, 'v3.3.5-169', 'the exact tag reaches the helper');
  // The request is one-shot: the same answer again starts nothing
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5-169', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  assert.strictEqual(runs.length, 1, 'a used request cannot start again');
  // A fresh want keeps the target for this binding but gets a new request
  r.sign._want({ update: r.sign.latest });
  echo = r.of(T.WANT).pop();
  assert.strictEqual(echo.updateTarget, want.updateTarget);
  assert.notStrictEqual(echo.updateRequest, want.updateRequest);

  // Withdrawing the update setting retires an automatic promise: its late answer cannot start
  r.sign.set({ update: false });
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5-169', updateTarget: echo.updateTarget, updateRequest: echo.updateRequest });
  assert.strictEqual(runs.length, 1, 'no run after the withdrawal');
  assert.ok(r.of(T.EV).some((e) => e.ev === 'error'), 'the refusal is said, not turned into a refresh');

  // Ask first withdraws acquiescence too; an explicit now promise survives unrelated changes
  r.sign.set({ update: true, how: 'ask' });
  r.sign._want({ now: true, update: r.sign.latest });
  const nowWant = r.of(T.WANT).pop();
  r.sign.set({ days: 4 });
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: '3.3.5-169', updateTarget: nowWant.updateTarget, updateRequest: nowWant.updateRequest });
  assert.strictEqual(runs.length, 2, 'an explicit now promise still starts');
  assert.strictEqual(runs[1].req.update_tag, '3.3.5-169');

  // A-B-A relink is a new binding lifetime: the old target and request are refused
  r.sign._look = () => {};
  r.sign.devices.push({ udid: OTHER, name: 'Another iPhone', muxUdid: OTHER, coreId: '', connection: 'usb' });
  const target0 = r.sign._updateTarget();
  r.sign.set({ udid: OTHER, bind: true, session: 'phone-1' });
  r.sign.set({ udid: UDID, bind: true, session: 'phone-1' });
  assert.notStrictEqual(r.sign._updateTarget(), target0);
  const beforeRelink = runs.length;
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5-169', updateTarget: nowWant.updateTarget, updateRequest: nowWant.updateRequest });
  assert.strictEqual(runs.length, beforeRelink, 'a stale target starts nothing');

  // A Mesh view is a fresh object on every read: the same authenticated owner still binds, and a
  // replacement connection for that same device retires the promise.
  r = await pinnedRig();
  const runsView = [];
  r.sign._start = (run, req) => runsView.push({ run, req });
  r.sign._look = () => {};
  r.sign.set({ udid: UDID, bind: true, session: 'phone-1' });
  const socket = {};
  let live = { os: 'ios', deviceId: 'phone-1', pairId: 'pair-1', authed: true, name: 'An iPhone', ws: socket };
  Object.defineProperty(r.link, 'current', { configurable: true, get: () => ({ ...live }) });
  r.sign._want({ update: r.sign.latest });
  want = r.of(T.WANT).pop();
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5-169', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  assert.strictEqual(runsView.length, 1, 'a fresh view of the same owner still starts');
  r.sign._want({ update: r.sign.latest });
  want = r.of(T.WANT).pop();
  live = { ...live, ws: {} }; // another connection from the same device
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5-169', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  assert.strictEqual(runsView.length, 1, 'a replacement connection retires the promise');
  delete r.link.current;
  r.link.current = { os: 'ios', deviceId: 'phone-1', pairId: 'pair-1', authed: true, name: 'An iPhone' };
  r.sign.close();

  // A disagreeing or malformed tag is refused; the v-less form and a marketing-only release are accepted
  r = await pinnedRig();
  const runs2 = [];
  r.sign._start = (run, req) => runs2.push(req);
  r.sign._want({ update: r.sign.latest });
  want = r.of(T.WANT).pop();
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5-170', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'not a tag', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  assert.strictEqual(runs2.length, 0);
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: '3.3.5-169', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  assert.strictEqual(runs2[0].update_tag, '3.3.5-169');
  // A marketing-only tag is a different release from one that names a build: a missing build is
  // not a wildcard (the full label is compared, with at most one leading v).
  r.sign._want({ update: r.sign.latest });
  want = r.of(T.WANT).pop();
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  assert.strictEqual(runs2.length, 1, 'a missing build is not a wildcard');
  r.sign.latest = '3.3.5';
  r.sign._want({ update: r.sign.latest });
  want = r.of(T.WANT).pop();
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  assert.strictEqual(runs2[1].update_tag, 'v3.3.5');
  // A malformed present field is refused too
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5', updateTarget: want.updateTarget, updateRequest: 'short' });
  assert.strictEqual(runs2.length, 2);
  r.sign.close();

  // The phone withdrawing automation retires an automatic promise even off/on while the device is
  // being looked for; an explicit now is the person's own action and survives.
  r = await pinnedRig();
  const runsW = [];
  r.sign._start = (run, req) => runsW.push({ run, req });
  r.sign._look = () => {};
  r.sign.set({ udid: UDID, bind: true, session: 'phone-1' });
  r.sign._auto = () => {};
  r.sign._want({ update: r.sign.latest });
  want = r.of(T.WANT).pop();
  let resume;
  const waiting = new Promise((res) => { resume = res; });
  const known = r.sign.devices;
  r.sign.devices = [];
  r.sign._look = () => waiting;
  const starting = r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5-169', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  r.link.emit(T.STATE, { signedIn: true, until: FUTURE, auto: false, updateV: 1 });
  r.link.emit(T.STATE, { signedIn: true, until: FUTURE, auto: true, updateV: 1 });
  r.sign.devices = known;
  r.sign._look = () => Promise.resolve();
  resume();
  await starting;
  assert.strictEqual(runsW.length, 0, 'automatic acquiescence withdrawn even off/on cannot start');
  r.sign._want({ now: true, update: r.sign.latest });
  want = r.of(T.WANT).pop();
  r.link.emit(T.STATE, { signedIn: true, until: FUTURE, auto: false, updateV: 1 });
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5-169', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  assert.strictEqual(runsW.length, 1, 'an explicit now survives the phone withdrawing automation');
  r.sign.close();

  // A release superseded after the want: the promise and the release known now must both agree
  r = await pinnedRig();
  const runs6 = [];
  r.sign._start = (run, req) => runs6.push(req);
  r.sign._want({ update: r.sign.latest });
  want = r.of(T.WANT).pop();
  r.sign.latest = '3.3.5-170'; // a newer release is found before the phone answers
  r.sign._tellPhone();
  await r.sign._phoneStart({ update: true, updateV: 1, updateTag: 'v3.3.5-169', updateTarget: want.updateTarget, updateRequest: want.updateRequest });
  assert.strictEqual(runs6.length, 0, 'a promise for a superseded release cannot start');
  assert.ok(r.of(T.EV).some((e) => e.ev === 'error'), 'the refusal is said, not turned into a refresh');
  r.sign.close();

  // An old phone keeps the legacy update, and a peer that understands updates is never downgraded
  r = rig({ keep: true });
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  r.sign.info.updatePin = 1;
  r.sign.latest = '3.3.5-169';
  const runs3 = [];
  r.sign._start = (run, req) => runs3.push(req);
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true });
  r.sign._want({ update: r.sign.latest });
  want = r.of(T.WANT).pop();
  assert.ok(want.update && !want.updateV && !want.updateRequest, 'legacy fields only');
  await r.sign._phoneStart({ update: true });
  assert.ok(runs3.length === 1 && !runs3[0].update_tag, 'a legacy update stays a legacy update');
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true, updateV: 1 });
  r.sign._want({ update: r.sign.latest });
  const n = r.of(T.WANT).length;
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true }); // its flag is lost for a moment
  r.sign._want({ update: r.sign.latest });
  assert.strictEqual(r.of(T.WANT).length, n, 'never a legacy update after a negotiated one');
  // Without a helper that pins, nothing is offered rather than an unpinned update
  r.sign.info.updatePin = false;
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true, updateV: 1 });
  const m = r.of(T.WANT).length;
  r.sign._want({ update: r.sign.latest });
  assert.strictEqual(r.of(T.WANT).length, m);
  r.sign.close();

  // On and off in step with the iPhone's App refresh
  r = rig({ on: false });
  r.link.emit(T.STATE, { signedIn: false });
  assert.strictEqual(r.of(T.INFO).pop().on, false);
  r.link.emit(T.SET, { on: true }); // switched on there (after its warning)
  assert.strictEqual(r.cfg().on, true);
  let info = r.of(T.INFO).pop();
  assert.ok(info.on === true && info.switched === false, 'the iPhone did it: not echoed as a switch');
  r.sign.set({ on: false }); // switched off here
  info = r.of(T.INFO).find((m) => m.switched);
  assert.ok(info && info.on === false, 'the iPhone is told it was switched off here');
  r.link.emit(T.STATE, { signedIn: false });
  assert.strictEqual(r.of(T.INFO).pop().switched, false, 'said once');
  r.link.emit(T.SET, { on: 'yes' });
  assert.strictEqual(r.cfg().on, false, 'only a real on/off');
  r.sign.close();

  // Two devices seen (an iPad and the iPhone): the iPhone's own TwinDesk date says which is it, its
  // apps are sent to it, and kept there while this computer no longer sees it.
  process.env.IOSSIGN_TWO = '1';
  r = rig();
  r.link.emit('welcome');
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: 1, expires: TWO_EXP });
  await until('the iPhone found', () => r.sign.view.udid === UDID2);
  assert.strictEqual(r.cfg().device['phone-1'], UDID2, 'kept as this iPhone');
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: 1, expires: TWO_EXP });
  assert.deepStrictEqual(r.of(T.INFO).pop().apps.map((a) => a.name), ['TwinDesk', 'Other']);
  process.env.IOSSIGN_TWO = 'gone';
  await r.sign._look();
  assert.strictEqual(r.sign.view.udid, '', 'not seen now');
  info = r.of(T.INFO).pop();
  assert.ok(info.seen === false && info.apps.length === 2, 'its apps as last looked at');
  r.sign.close();

  // After a restart the apps last looked at are still sent, before this computer sees the device again.
  const before = r.cfg();
  assert.strictEqual(before.apps[UDID2].length, 2, 'kept in the settings');
  r = rig({ ...before });
  r.link.emit(T.STATE, { signedIn: true, email: 'a@b.c', until: 1, expires: TWO_EXP });
  info = r.of(T.INFO).pop();
  assert.deepStrictEqual(info.apps.map((a) => a.name), ['TwinDesk', 'Other']);
  r.sign.set({ on: false });
  await until('forgotten', () => r.cfg().apps === undefined);
  r.sign.close();
  r = rig({ ...before, apps: { 'not-a-udid': [{ bundleId: 'x' }], [UDID2]: [{ bundleId: 1 }, null, { bundleId: 'com.example.other', name: 'Other' }] } });
  assert.deepStrictEqual(Object.keys(r.sign.apps), [UDID2]);
  assert.deepStrictEqual(r.sign.apps[UDID2].map((a) => a.name), ['Other']);
  r.sign.close();
  delete process.env.IOSSIGN_TWO;

  // The expiry match is only a suggestion: an explicit binding is never overridden by it (review
  // finding). While the iPhone is connected, the device the person picked stays the target even
  // when another device's cached TwinDesk expiry matches the phone's own.
  r = rig({ device: { 'phone-1': UDID } });
  r.sign.devices = [{ udid: UDID }, { udid: UDID2 }];
  const exp2 = Math.floor(Date.now() / 1000) + 3 * 86400;
  r.sign.phone = { signedIn: true, expires: exp2 };
  r.sign.apps = { [UDID]: [], [UDID2]: [{ bundleId: 'io.github.alexfoxtm.twindesk.ios.X', twindesk: true, expires: exp2 }] };
  assert.strictEqual(r.sign._byPhone(new Set([UDID, UDID2])), UDID2, 'the expiry match alone suggests the other device');
  assert.strictEqual(r.sign._udid(), UDID, 'the bound device is not overridden by the suggestion');

  // The bound device absent: no other one is selected silently, wired or the single remaining.
  // usbSerials is the injected cable list the wired fallback really reads.
  r.sign.usbSerials = () => [UDID2];
  r.sign.devices = [{ udid: UDID2 }];
  assert.strictEqual(r.sign._udid(), '', 'an absent bound device selects nothing');
  r.sign.devices = [{ udid: UDID }];
  assert.strictEqual(r.sign._udid(), UDID, 'the bound device when it is there');
  r.sign.devices = [{ udid: UDID }, { udid: UDID2 }];
  assert.strictEqual(r.sign._udid(), UDID, 'the bound device wins over a wired other one');
  r.sign.close();

  // With nothing bound, a cabled device is still found (the old convenience is kept).
  r = rig({}, { usbSerials: () => [UDID2] });
  r.sign.devices = [{ udid: UDID }, { udid: UDID2 }];
  assert.strictEqual(r.sign._udid(), UDID2, 'no binding: the wired device is chosen');
  r.sign.close();

  // A released (forgotten) pairing is no longer the owner: its binding is not read, and a look
  // does not remember a device for it again while it is released.
  r = rig({ on: false, device: { 'phone-1': UDID } });
  r.link.current = { os: 'ios', deviceId: 'phone-1', pairId: 'pair-2', authed: true, released: true };
  assert.strictEqual(r.sign._boundUdid(), '', 'a released pairing owns no binding');
  r.sign.close();
  r = rig({ on: false });
  r.sign.devices = [{ udid: UDID }];
  r.link.current = { os: 'ios', deviceId: 'phone-1', pairId: 'pair-1', authed: true, released: true };
  r.sign._remember(r.sign._udid());
  assert.strictEqual(r.cfg().device, undefined, 'a released pairing is remembered as no device');
  r.sign.close();

  // One iPhone's binding is never read for another.
  r = rig({ on: false, device: { 'phone-old': UDID } });
  assert.strictEqual(r.sign._boundUdid(), '', 'another peer’s binding is not read for this one');
  r.sign.close();

  // Expired: TwinDesk's date has passed on the device. The page is told, the notification comes
  // once, and revive refreshes every app in one run: the saved session, or an Apple ID typed here.
  r = rig({ keep: true, auto: false }, { cacheDir });
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  assert.strictEqual(r.sign.view.expired, null, 'nothing expired yet');
  const told = [];
  r.sign.on('expired', (x) => told.push(x));
  r.sign.apps[UDID] = [
    { bundleId: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', name: 'TwinDesk', expires: Math.floor(Date.now() / 1000) - 60, twindesk: true },
    { bundleId: 'com.example.Fine', name: 'Fine', expires: Math.floor(Date.now() / 1000) + 86400, twindesk: false },
  ];
  r.sign._look = async () => {}; // the stand-in's apps would replace these
  const x = r.sign.view.expired;
  assert.deepStrictEqual([x.udid, x.seen, x.name, x.apps.map((a) => a.name)], [UDID, true, 'An iPhone', ['TwinDesk']]);
  r.sign._sayExpired();
  r.sign._sayExpired();
  assert.strictEqual(told.length, 1, 'said once for this expiry');
  assert.strictEqual(told[0].seen, true);
  r.sign.info.anyIpa = true;
  const reqs8 = [];
  r.sign._start = (run, req) => reqs8.push({ run, req });
  r.sign.act({ a: 'revive', udid: UDID });
  assert.strictEqual(reqs8.length, 0, 'no session saved: nothing starts');
  assert.match(r.sign.last.error.message, /No saved session/);
  r.sign.act({ a: 'revive', udid: UDID, email: ' me@x.y ', password: 'pw' });
  assert.strictEqual(reqs8.length, 1);
  assert.deepStrictEqual([reqs8[0].req.email, reqs8[0].req.password, reqs8[0].run.from, reqs8[0].run.all], ['me@x.y', 'pw', 'here', true]);
  assert.deepStrictEqual(reqs8[0].req.refresh_all.map((a) => a.bundle), ['io.github.alexfoxtm.twindesk.ios.ABCDEF1234', 'com.example.Fine'], 'every app, not only the expired');
  r.sign.kept[UDID] = { email: 'a@b.c', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  r.sign.setCfg({ keptFacts: { [UDID]: stateFacts(r.sign.kept[UDID]) } });
  const shownReviveOwn = { for: UDID, udid: UDID, email: 'a@b.c' };
  r.sign.act({ a: 'revive', udid: UDID, saved: shownReviveOwn });
  assert.strictEqual(reqs8.length, 2);
  assert.deepStrictEqual([reqs8[1].req.state.email, reqs8[1].req.password, reqs8[1].run.from], ['a@b.c', undefined, 'kept']);
  // No shown binding: a saved copy is never chosen; with no phone shown either, it refuses.
  const nNoShown = reqs8.length;
  r.sign.act({ a: 'revive', udid: UDID });
  assert.strictEqual(reqs8.length, nNoShown, 'no shown binding: no saved copy');
  assert.match(r.sign.last.error.message, /No saved session/);
  // Another target, and the same target with another account, are refused.
  r.sign.act({ a: 'revive', udid: UDID, saved: { for: UDID2, udid: UDID, email: 'a@b.c' } });
  assert.strictEqual(reqs8.length, nNoShown, 'another target: refused');
  assert.match(r.sign.last.error.message, /No saved session for the Apple ID shown/);
  r.sign.setCfg({ keptFacts: { [UDID]: { email: 'z@y.x', signedIn: true, until: Date.now() + 25 * 3600 * 1000 } } });
  r.sign.act({ a: 'revive', udid: UDID, saved: shownReviveOwn });
  assert.strictEqual(reqs8.length, nNoShown, 'same source, another email: refused');
  assert.match(r.sign.last.error.message, /No saved session for the Apple ID shown/);
  // Under a day left: the card does not start a run the helper would refuse for a password.
  r.sign.setCfg({ keptFacts: { [UDID]: { email: 'a@b.c', signedIn: true, until: Date.now() + 3600 * 1000 } } });
  r.sign.act({ a: 'revive', udid: UDID, saved: shownReviveOwn });
  assert.strictEqual(reqs8.length, 2, 'under a day left: not started');
  assert.match(r.sign.last.error.message, /No saved session/);
  // Across the cutoff while the expired card is shown: revive uses another device's copy only
  // for the same Apple ID, and refuses when either identity is unknown.
  const SAVED_B = '00008110-000000000000BBBB';
  r.sign.kept[UDID] = { email: 'a@b.c', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  r.sign.kept[SAVED_B] = { email: 'x@y.z', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  const facts2 = (own, other) => r.sign.setCfg({ keptFacts: { [UDID]: own, [SAVED_B]: other } });
  facts2({ email: 'a@b.c', signedIn: true, until: Date.now() + 25 * 3600 * 1000 },
    { email: 'x@y.z', signedIn: true, until: Date.now() + 25 * 3600 * 1000 });
  assert.deepStrictEqual(r.sign.view.saved, { udid: UDID, email: 'a@b.c', other: false }, 'the card shows its own session');
  const shownReviveA = { for: UDID, udid: UDID, email: 'a@b.c' };
  facts2({ email: 'a@b.c', signedIn: true, until: Date.now() + 3600 * 1000 },
    { email: 'x@y.z', signedIn: true, until: Date.now() + 25 * 3600 * 1000 });
  assert.strictEqual(r.sign.view.saved, null, 'revive: crossed the margin, another account is not offered');
  const n2 = reqs8.length;
  r.sign.act({ a: 'revive', udid: UDID, saved: shownReviveA });
  assert.strictEqual(reqs8.length, n2, 'revive refuses after the cutoff instead of signing another account');
  assert.match(r.sign.last.error.message, /No saved session/);
  r.sign.kept[SAVED_B] = { email: 'a@b.c', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  facts2({ email: 'a@b.c', signedIn: true, until: Date.now() + 3600 * 1000 },
    { email: 'a@b.c', signedIn: true, until: Date.now() + 25 * 3600 * 1000 });
  r.sign.act({ a: 'revive', udid: UDID, saved: shownReviveA });
  assert.strictEqual(reqs8.length, n2 + 1, 'the same Apple ID is still used');
  assert.strictEqual(reqs8.at(-1).req.state.email, 'a@b.c');
  // Phone fallback boundary: a saved choice that vanished is refused, never retried on the phone;
  // with no saved binding shown, the phone path the page showed is still asked.
  r.sign.phone = { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true };
  const wantsPhone = r.of(T.WANT).length;
  facts2({ email: 'a@b.c', signedIn: true, until: Date.now() - 1000 },
    { email: 'x@y.z', signedIn: true, until: Date.now() - 1000 });
  r.sign.act({ a: 'revive', udid: UDID, saved: shownReviveA });
  assert.strictEqual(r.of(T.WANT).length, wantsPhone, 'a vanished saved choice does not fall back to the phone');
  assert.match(r.sign.last.error.message, /No saved session for the Apple ID shown/);
  r.sign.act({ a: 'revive', udid: UDID });
  assert.strictEqual(r.of(T.WANT).length, wantsPhone + 1, 'no shown binding: the phone path is asked');
  // The card's saved session changes between the page and the click: another account is refused,
  // and the same Apple ID from another device is still used.
  r.sign.kept[SAVED_C] = { email: 'c@d.e', xcode_token: 't', xcode_token_expiry: String(FUTURE) };
  facts2({ email: 'a@b.c', signedIn: true, until: Date.now() + 3600 * 1000 },
    { email: 'a@b.c', signedIn: true, until: Date.now() + 25 * 3600 * 1000 });
  const shownRevive = { for: UDID, udid: r.sign.view.saved.udid, email: r.sign.view.saved.email };
  assert.deepStrictEqual(r.sign.view.saved, { udid: SAVED_B, email: 'a@b.c', other: true });
  const reviveFacts = (b, c) => r.sign.setCfg({ keptFacts: {
    [SAVED_B]: { email: 'a@b.c', signedIn: true, until: b },
    [SAVED_C]: { email: c.email, signedIn: true, until: c.until } } });
  reviveFacts(Date.now() + 3600 * 1000, { email: 'c@d.e', until: Date.now() + 25 * 3600 * 1000 });
  assert.deepStrictEqual(r.sign.view.saved, { udid: SAVED_C, email: 'c@d.e', other: true });
  const n3 = reqs8.length;
  r.sign.act({ a: 'revive', udid: UDID, saved: shownRevive });
  assert.strictEqual(reqs8.length, n3, 'revive refuses the changed account');
  assert.match(r.sign.last.error.message, /No saved session for the Apple ID shown/);
  reviveFacts(Date.now() + 3600 * 1000, { email: 'A@B.c', until: Date.now() + 25 * 3600 * 1000 });
  r.sign.kept[SAVED_C] = { ...r.sign.kept[SAVED_C], email: 'A@B.c' };
  r.sign.act({ a: 'revive', udid: UDID, saved: shownRevive });
  assert.strictEqual(reqs8.length, n3 + 1, 'the same Apple ID from the new device is still used');
  assert.strictEqual(reqs8.at(-1).req.state.email, 'A@B.c');
  // A run already going: the notification waits
  r.sign.setCfg({ told: '' });
  r.sign.run = { from: 'kept' };
  r.sign._sayExpired();
  assert.strictEqual(told.length, 1);
  r.sign.run = null;
  // Not seen now: the device whose TwinDesk expired, as last looked at
  r.sign.devices = [];
  assert.deepStrictEqual([r.sign.view.expired.udid, r.sign.view.expired.seen], [UDID, false]);
  r.sign.close();

  // The expired card's device is the only one signed: A leaves after its card rendered, and a
  // revive for A must not sign B, the device _ready would resolve instead.
  r = rig({ keep: false });
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  r.sign.setCfg({ device: {} }); // nothing bound: the sole device left is what _udid resolves
  r.sign.info.anyIpa = true;
  const goneAt = Math.floor(Date.now() / 1000) - 60;
  r.sign.apps[UDID] = [{ bundleId: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', name: 'TwinDesk', expires: goneAt, twindesk: true }];
  r.sign.apps[UDID2] = [{ bundleId: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', name: 'TwinDesk', expires: goneAt, twindesk: true }];
  const reqs9 = [];
  r.sign._start = (run, req) => reqs9.push({ run, req });
  r.sign.devices = [{ udid: UDID2 }]; // A disconnected: B is the only one left
  r.sign.act({ a: 'revive', udid: UDID, email: 'a@b.c', password: 'pw' });
  assert.strictEqual(reqs9.length, 0, 'A is gone: B is not signed instead');
  assert.strictEqual(r.sign.last.error.kind, 'device');
  // With A present, the same request signs A.
  r.sign.devices = [{ udid: UDID }, { udid: UDID2 }];
  r.sign.setCfg({ device: { 'phone-1': UDID } });
  r.sign.act({ a: 'revive', udid: UDID, email: 'a@b.c', password: 'pw' });
  assert.deepStrictEqual(reqs9.map((x) => [x.run.udid, x.req.udid]), [[UDID, UDID]]);
  r.sign.close();

  // Each device's expiry is said once: A, B, then A again is two notifications, one per device.
  r = rig({ keep: false });
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  r.sign.devices = [{ udid: UDID }, { udid: UDID2 }];
  const told2 = [];
  r.sign.on('expired', (x) => told2.push(x.udid));
  r.sign.apps[UDID] = [{ bundleId: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', name: 'TwinDesk', expires: goneAt, twindesk: true }];
  r.sign.apps[UDID2] = [{ bundleId: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', name: 'TwinDesk', expires: goneAt - 10, twindesk: true }];
  const show = (u) => r.sign.setCfg({ device: { 'phone-1': u } });
  show(UDID); r.sign._sayExpired();
  show(UDID2); r.sign._sayExpired();
  show(UDID); r.sign._sayExpired();
  assert.deepStrictEqual(told2, [UDID, UDID2], 'A once, B once, A again not twice');
  assert.deepStrictEqual(r.cfg().told, { [UDID]: `${UDID} ${goneAt}`, [UDID2]: `${UDID2} ${goneAt - 10}` }, 'each device keeps its own');
  // A newer expiry on A is a new notification.
  r.sign.apps[UDID][0].expires = goneAt - 20;
  r.sign._sayExpired();
  assert.deepStrictEqual(told2, [UDID, UDID2, UDID]);
  // An older saved string (one device's last) is still read as that device's.
  r.sign.setCfg({ told: `${UDID} ${goneAt - 20}` });
  r.sign._sayExpired();
  assert.strictEqual(told2.length, 3, 'the legacy shape still remembers A');
  r.sign.close();

  // USB keeps A selected after the live session moves to B. revive asks the iPhone only for that
  // same device, as refreshAll does, and does not queue B.
  r = rig({ keep: false, auto: false, mode: 'apple' });
  await until('the device', () => r.sign.view.udid === UDID && r.sign.view.available);
  r.sign._look = async () => {};
  r.sign.developer = { bundled() { return false; } };
  r.sign.devices = [
    { udid: UDID, name: 'Phone A', muxUdid: UDID, usb: true, connection: 'usb' },
    { udid: UDID2, name: 'Phone B', muxUdid: UDID2, usb: false, connection: 'wifi' },
  ];
  r.sign.usbSerials = () => [UDID];
  r.sign.setCfg({ mode: 'apple', keep: false, appleDevice: UDID, device: { 'phone-1': UDID2 } });
  r.sign.apps[UDID] = [{ bundleId: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', name: 'TwinDesk', expires: Math.floor(Date.now() / 1000) - 60, twindesk: true }];
  r.sign.phone = { signedIn: true, email: 'a@b.c', until: FUTURE, auto: true };
  assert.strictEqual(r.sign._udid(), UDID, 'USB selection stays on A');
  assert.strictEqual(r.sign._udid({ session: true }), UDID2, 'the live session is B');
  const wants = r.of(T.WANT).length;
  r.sign.refreshAll(UDID);
  r.sign.act({ a: 'revive', udid: UDID });
  assert.strictEqual(r.of(T.WANT).length, wants, 'revive does not ask B while A stays selected');
  assert.ok(!r.sign.queued, 'revive does not queue B');
  r.sign.setCfg({ device: { 'phone-1': UDID } });
  r.sign.act({ a: 'revive', udid: UDID });
  assert.strictEqual(r.of(T.WANT).length, wants + 1, 'the same live device is still asked');
  assert.deepStrictEqual([r.of(T.WANT).at(-1).now, r.of(T.WANT).at(-1).all], [true, true]);
  r.sign.close();

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('iossign: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
