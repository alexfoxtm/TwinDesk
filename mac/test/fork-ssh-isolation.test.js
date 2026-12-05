// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One test per fork SSH behaviour. A temp HOME holds Host twindesk, Host twindesk-<name> for the
// same nicknames, and macshare_* files. What remains after fork blocks are removed is compared byte for byte.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');
const { test, after } = require('node:test');

const root = path.join(__dirname, '..', '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fork-ssh-'));
const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
process.env.HOME = process.env.USERPROFILE = home;
after(() => {
  fs.rmSync(home, { recursive: true, force: true });
  for (const key of Object.keys(prev)) {
    if (prev[key] === undefined) delete process.env[key];
    else process.env[key] = prev[key];
  }
});

const P = require('../../shared/protocol.js');
const SshConfig = require('../../shared/sshconfig.js');
const { SshClient } = require('../ssh-client.js');

const sshDir = path.join(home, '.ssh');
const configPath = path.join(sshDir, 'config');
const directPath = path.join(sshDir, 'alexfoxtm_twindesk_known_hosts');
const KEYLINE = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIForkIsolationTestKey000000';
const INFO = { enabled: true, user: 'alex', port: 22, hostKeys: [KEYLINE] };
const DIRECT_KNOWN = 'already-there\n';
const DEVICES = [['twindesk-ryzen9', '10.0.0.21'], ['twindesk-mini', '10.0.0.22'], ['twindesk-air', '10.0.0.23'], ['twindesk-ble', '10.0.0.25'], ['twindesk-studio', '10.0.0.29']];
const MACSHARE = {
  macshare_ed25519: 'upstream-private\n', 'macshare_ed25519.pub': 'upstream-public\n',
  macshare_known_hosts: 'twindesk ssh-ed25519 AAAAUPSTREAM\n',
  'macshare_known_hosts-twindesk-ryzen9': 'keep-ryzen9\n', 'macshare_known_hosts-twindesk-mini': 'keep-mini\n',
};
const block = (alias, address, end) => `# >>> ${alias} (managed by TwinDesk, do not edit)\nHost ${alias}\n  HostName ${address}\n  Port 22\n  User upstream\n# <<< ${alias}${end}\n`;
const SEEDED = `Host work\n  HostName w.example\n\n${block('twindesk', '10.0.0.2', '')}\n${DEVICES.map(([alias, address]) => block(alias, address, ' (end)')).join('\n')}`;
const BASE = ['Host work', 'Host twindesk', ...DEVICES.map(([alias]) => `Host ${alias}`)];
const FORK_BLOCK = /\n# >>> alexfoxtm-twindesk[^\n]*\n[\s\S]*?\n# <<< alexfoxtm-twindesk[^\n]*\n/g;

const read = () => fs.readFileSync(configPath, 'utf8');
const hostLines = () => read().split('\n').filter((line) => line.startsWith('Host '));
const hasHost = (name) => hostLines().includes(`Host ${name}`);
const knownPath = (alias) => path.join(sshDir, `alexfoxtm_twindesk_known_hosts-${alias}`);
const at = (host, address) => assert.match(blockBody(read(), host), new RegExp(`HostName ${String(address).replace(/\./g, '\\.')}`));

function blockBody(text, host) {
  const atHost = text.indexOf(`Host ${host}\n`);
  assert.ok(atHost >= 0, `missing Host ${host}`);
  const rest = text.slice(atHost + `Host ${host}\n`.length);
  const end = rest.indexOf('\n# <<<');
  assert.ok(end > 0, `no end marker after ${host}`);
  return rest.slice(0, end);
}

function knownFile(host) {
  const line = blockBody(read(), host).split('\n').find((entry) => entry.startsWith('  UserKnownHostsFile '));
  assert.ok(line, `missing UserKnownHostsFile for ${host}`);
  const value = line.slice('  UserKnownHostsFile '.length);
  return value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
}

function writeSeed() {
  fs.rmSync(sshDir, { recursive: true, force: true });
  fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(configPath, SEEDED);
  for (const [name, body] of Object.entries(MACSHARE)) fs.writeFileSync(path.join(sshDir, name), body, { mode: 0o600 });
  fs.writeFileSync(directPath, DIRECT_KNOWN, { mode: 0o600 });
}

function upstream(label, direct = true) {
  assert.equal(read().replace(FORK_BLOCK, ''), SEEDED, label);
  assert.equal(fs.existsSync(`${configPath}.before-twindesk`), false, label);
  for (const [name, body] of Object.entries(MACSHARE)) assert.equal(fs.readFileSync(path.join(sshDir, name), 'utf8'), body, `${label} ${name}`);
  assert.deepEqual(fs.readdirSync(sshDir).filter((name) => name.startsWith('macshare') && !Object.hasOwn(MACSHARE, name)), [], label);
  if (direct) assert.equal(fs.readFileSync(directPath, 'utf8'), DIRECT_KNOWN, label);
}

function open(alias, isDefault = () => true, id) {
  const peer = new EventEmitter();
  peer.current = { transport: 'wifi' };
  peer.sendToClient = () => {};
  const box = { on: true };
  const mesh = alias ? { alias, isDefault, enabled: () => box.on } : null;
  if (mesh && id !== undefined) mesh.id = id;
  const client = new SshClient(peer, () => ({ terminal: { connectPc: box.on } }), mesh);
  return { peer, client, box };
}
const connect = (peer, address = '10.9.9.9', key = KEYLINE) => peer.emit(`t:${P.T.SSH_INFO}`, { ...INFO, hostKeys: [key] }, { transport: 'wifi', address });
const off = (unit) => { unit.box.on = false; unit.client.applySettings(); };
function captureError(fn) {
  const lines = [];
  const orig = console.error;
  console.error = (...args) => { lines.push(args.map(String).join(' ')); };
  try { fn(); } finally { console.error = orig; }
  return lines;
}
const chmodBack = (file) => { try { if (fs.existsSync(file)) fs.chmodSync(file, 0o600); } catch { /* already gone */ } };
function locked(file, mode, fn) {
  fs.chmodSync(file, mode);
  try { return fn(); } finally { chmodBack(file); }
}

test('upstream host blocks stay byte for byte', () => {
  writeSeed();
  const main = open('twindesk-ryzen9');
  main.client.takeDefault();
  upstream('disconnected takeDefault');
  connect(main.peer);
  main.client.takeDefault();
  upstream('connect');
  main.client.rename('twindesk-mini');
  upstream('rename');
  off(main);
  upstream('clear');

  const air = open('twindesk-air', () => false);
  connect(air.peer, '10.8.8.8');
  assert.equal(air.client.isDefault(), false);
  air.client.takeDefault();
  at('alexfoxtm-twindesk', '10.8.8.8');
  assert.ok(blockBody(read(), 'alexfoxtm-twindesk').includes(path.basename(knownPath('alexfoxtm-twindesk-air'))));
  const ble = open('twindesk-ble');
  connect(ble.peer, '10.7.7.7');
  ble.peer.emit(`t:${P.T.SSH_INFO}`, INFO, { transport: 'ble', address: '127.0.0.1' });
  assert.equal(hasHost('alexfoxtm-twindesk-air'), true);
  assert.equal(hasHost('alexfoxtm-twindesk-ble'), false);
  assert.equal(hasHost('alexfoxtm-twindesk'), false);
  upstream('bluetooth');

  const direct = open(null);
  connect(direct.peer, '10.3.3.3');
  assert.equal(direct.client.view.alias, 'alexfoxtm-twindesk');
  assert.equal(hasHost('alexfoxtm-twindesk-air'), true);
  upstream('direct connect', false);
  off(direct);
  assert.equal(hasHost('alexfoxtm-twindesk'), false);
  assert.equal(hasHost('alexfoxtm-twindesk-air'), true);
  assert.equal(fs.existsSync(directPath), false);
  upstream('direct clear', false);
  off(air);
  off(ble);
  assert.deepEqual(hostLines(), BASE);
  upstream('done', false);
});

test('fork entries are written and the unscoped path still owns Host twindesk', () => {
  writeSeed();
  const main = open('twindesk-ryzen9');
  connect(main.peer, '10.9.9.9');
  const known = knownPath('alexfoxtm-twindesk-ryzen9');
  assert.equal(main.client.view.alias, 'alexfoxtm-twindesk-ryzen9');
  assert.equal(main.client.status.ready, true);
  for (const host of ['alexfoxtm-twindesk-ryzen9', 'alexfoxtm-twindesk']) {
    const body = blockBody(read(), host);
    assert.match(body, /HostName 10\.9\.9\.9/);
    assert.match(body, /User alex/);
    assert.match(body, /alexfoxtm_twindesk_ed25519/);
    assert.equal(body.includes('macshare'), false);
    assert.ok(body.includes('alexfoxtm_twindesk_known_hosts-alexfoxtm-twindesk-ryzen9'), body);
  }
  const pinned = fs.readFileSync(known, 'utf8');
  assert.ok(pinned.includes(`alexfoxtm-twindesk-ryzen9 ${KEYLINE}`) && pinned.includes(`alexfoxtm-twindesk ${KEYLINE}`));
  assert.equal(pinned.split('\n').some((line) => line.startsWith('twindesk ')), false);
  const other = open('twindesk-air', () => false);
  connect(other.peer, '10.8.8.8');
  assert.equal(hasHost('alexfoxtm-twindesk-air'), true);
  at('alexfoxtm-twindesk', '10.9.9.9');
  off(main);
  off(other);
  assert.deepEqual(hostLines(), BASE);
  assert.equal(fs.existsSync(known), false);

  const plain = { address: '10.1.1.1', port: 22, user: 'me', identityFile: '/k', knownHostsFile: '/kh' };
  fs.writeFileSync(configPath, 'Host work\n  HostName w.example\n');
  SshConfig.setHost(plain);
  SshConfig.setHost({ ...plain, address: '10.1.1.2' }, 'twindesk-ryzen9');
  assert.match(read(), /Host twindesk\n {2}HostName 10\.1\.1\.1/);
  assert.match(read(), /Host twindesk-ryzen9\n {2}HostName 10\.1\.1\.2/);
  assert.ok(read().startsWith('Host work\n  HostName w.example\n'));
  SshConfig.setHost(null, 'twindesk-ryzen9');
  assert.match(read(), /Host twindesk\n {2}HostName 10\.1\.1\.1/);
  assert.equal(read().includes('twindesk-ryzen9'), false);
  SshConfig.setHost(null);
  assert.equal(read(), 'Host work\n  HostName w.example\n');
  assert.equal(SshConfig.aliasFor('Ryzen9', 'x', 'fork'), 'alexfoxtm-twindesk-ryzen9');
  assert.equal(SshConfig.aliasFor('Ryzen9', 'x'), 'twindesk-ryzen9');
});

test('setHost leaves an unreadable config unchanged', () => {
  writeSeed();
  const original = fs.readFileSync(configPath);
  const host = { address: '10.9.9.9', port: 22, user: 'alex', identityFile: '/k', knownHostsFile: '/kh' };
  // The backup is already there, so a setHost that treats a failed read as an empty file
  // goes on to write. Mode 0200 is write-only: the owner can still replace the bytes.
  fs.writeFileSync(`${configPath}.before-alexfoxtm-twindesk`, 'fork-backup\n');
  fs.writeFileSync(`${configPath}.before-twindesk`, 'upstream-backup\n');
  try {
    for (const scope of ['fork', undefined]) {
      fs.chmodSync(configPath, 0o200);
      assert.throws(() => SshConfig.setHost(host, scope), (err) => err && err.code === 'EACCES');
      fs.chmodSync(configPath, 0o600);
      assert.equal(fs.readFileSync(configPath).equals(original), true);
    }
    assert.equal(fs.readFileSync(`${configPath}.before-alexfoxtm-twindesk`, 'utf8'), 'fork-backup\n');
  } finally {
    chmodBack(configPath);
  }
});

test('a failed pin write clears the fork default', () => {
  writeSeed();
  const a = open('twindesk-ryzen9');
  const b = open('twindesk-mini', () => false);
  connect(a.peer, '10.1.1.1');
  connect(b.peer, '10.2.2.2');
  const bKnown = knownPath('alexfoxtm-twindesk-mini');
  const pin = fs.readFileSync(bKnown, 'utf8');
  let changes = 0;
  b.client.on('change', () => { changes += 1; });
  locked(bKnown, 0o400, () => {
    const logged = captureError(() => b.client.takeDefault());
    assert.equal(hasHost('alexfoxtm-twindesk'), false);
    at('alexfoxtm-twindesk-ryzen9', '10.1.1.1');
    at('alexfoxtm-twindesk-mini', '10.2.2.2');
    assert.equal(fs.readFileSync(bKnown, 'utf8'), pin);
    assert.equal(a.client.status.ready, true);
    assert.equal(b.client.status.ready, false);
    assert.match(b.client.status.why, /EACCES/);
    assert.equal(changes, 1);
    assert.ok(logged.some((line) => line.includes('could not install alexfoxtm-twindesk')));
    upstream('pin failure');
  });
});

test('disconnect and a disabled answer clear only that unit', () => {
  writeSeed();
  let selected = 'a';
  const a = open('twindesk-ryzen9', () => selected === 'a');
  const b = open('twindesk-mini', () => selected === 'b');
  connect(a.peer, '10.1.1.1');
  connect(b.peer, '10.2.2.2');
  const bKnown = knownPath('alexfoxtm-twindesk-mini');
  assert.equal(hasHost('alexfoxtm-twindesk-mini'), true);
  b.peer.emit(`t:${P.T.SSH_INFO}`, { enabled: false, why: 'not_allowed' }, { transport: 'wifi', address: '10.2.2.2' });
  assert.equal(b.client.status.why, 'not_allowed');
  assert.equal(hasHost('alexfoxtm-twindesk-mini'), false);
  assert.equal(fs.existsSync(bKnown), false);
  at('alexfoxtm-twindesk', '10.1.1.1');
  assert.equal(a.client.status.ready, true);
  connect(b.peer, '10.2.2.2');
  b.peer.emit('closed');
  assert.equal(hasHost('alexfoxtm-twindesk-mini'), false);
  assert.equal(fs.existsSync(bKnown), false);
  at('alexfoxtm-twindesk', '10.1.1.1');
  a.peer.emit('closed');
  assert.equal(hasHost('alexfoxtm-twindesk-ryzen9') || hasHost('alexfoxtm-twindesk'), false);
  connect(a.peer, '10.1.1.1');
  connect(b.peer, '10.2.2.2');
  selected = 'b';
  b.client.takeDefault();
  a.peer.emit('closed');
  assert.equal(hasHost('alexfoxtm-twindesk-ryzen9'), false);
  at('alexfoxtm-twindesk', '10.2.2.2');
  at('alexfoxtm-twindesk-mini', '10.2.2.2');
  selected = 'a';
  connect(a.peer, '10.1.1.1');
  a.client.takeDefault();
  a.peer.emit(`t:${P.T.SSH_INFO}`, { enabled: false, why: 'remote_login_off' }, { transport: 'wifi', address: '10.1.1.1' });
  assert.equal(a.client.status.why, 'remote_login_off');
  assert.equal(hasHost('alexfoxtm-twindesk') || hasHost('alexfoxtm-twindesk-ryzen9'), false);
  at('alexfoxtm-twindesk-mini', '10.2.2.2');
  const direct = open(null);
  connect(direct.peer, '10.3.3.3');
  direct.peer.emit('closed');
  assert.equal(hasHost('alexfoxtm-twindesk'), false);
  assert.equal(fs.existsSync(directPath), false);
  at('alexfoxtm-twindesk-mini', '10.2.2.2');
  upstream('disconnect', false);
});

test('a selection with no terminal unit clears only the fork default', () => {
  writeSeed();
  const host = { address: '10.9.9.9', port: 22, user: 'alex', identityFile: '/k', knownHostsFile: '/kh' };
  SshConfig.setHost(host, 'fork');
  const phone = { id: 'phone-1', peerOs: 'android', connected: true, displayName() { return 'Pixel'; }, ctx: null };
  const selected = [];
  const noop = () => {};
  const meshHub = {
    selectedId: phone.id, device: { id: 'mac-self' }, pairing: { paired: [] },
    server: { setMaxListeners: noop }, links: { get: () => null }, audioRoute: () => ({}),
    sessions: { get: (id) => (id === phone.id ? phone : null), list: () => [phone] },
    bus: { on: noop, onPeer: noop, send: noop, connectedIds: () => [] },
    route: () => ({ targetId: null, refresh: noop, on: noop, once: noop, off: noop, listenerCount: () => 0, emit: noop }),
    on(event, fn) { if (event === 'selected') selected.push(fn); },
  };
  const realLoad = Module._load;
  const mark = `${path.sep}mac${path.sep}mesh${path.sep}services.js`;
  const pass = new Set(['shared/protocol.js', 'shared/sshconfig.js', 'shared/papps-mesh.js', 'mac/ssh-client.js'].map((rel) => fs.realpathSync(path.join(root, rel))));
  const inst = () => new Proxy({}, { get(t, k) { if (typeof k === 'symbol') return undefined; if (k === 'byId') return t.byId ||= new Map(); if (k === 'launched') return t.launched ||= new Set(); if (k === 'focused') return false; if (!Object.hasOwn(t, k)) t[k] = () => t.box; return t[k]; }, set(t, k, v) { t[k] = v; return true; } });
  // Methods have to return the proxy, not the target. Wire that after the proxy exists.
  const instance = () => { const box = inst(); box.box = box; return box; };
  const ctor = function Stub() { return instance(); };
  const stub = new Proxy(ctor, { get(_t, k) { if (typeof k === 'symbol') return undefined; if (k === 'meshFileClip') return () => ctor; if (k === 'filesRelay') return instance; if (k === 'linkStats') return () => noop; if (k === 'channel') return (x) => x; return ctor; } });
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { powerSaveBlocker: { start: () => 1, stop: noop }, app: { getPath: () => sshDir } };
    if (!parent?.filename?.endsWith(mark) || !request.startsWith('.')) return realLoad.apply(this, arguments);
    const resolved = path.resolve(path.dirname(parent.filename), request);
    const file = fs.existsSync(resolved) ? resolved : `${resolved}.js`;
    try { const real = fs.realpathSync(fs.existsSync(file) ? file : resolved); if (pass.has(real)) return realLoad.apply(this, arguments); }
    catch { /* missing module becomes a stub */ }
    return stub;
  };
  try {
    delete process.env.TWINDESK_NETEM_PHONE;
    delete process.env.TWINDESK_LINK_STATS;
    const started = require('../mesh/services.js').startServices({
      server: { setMaxListeners: noop, current: null },
      getSettings: () => ({ app: { keepAwake: false, keepAwakeAlways: false }, terminal: { connectPc: true }, keys: { swapCtrlCmd: false }, streamInput: false }),
      pushState: noop, onHelperReady: noop, hub: meshHub, mesh: { peers: () => [], get: () => null }, layoutSync: null, selfName: () => 'Studio', consent: null,
    });
    assert.equal(started.sshClient.byId.size, 0);
    assert.ok(hasHost('alexfoxtm-twindesk'));
    selected[0](phone.id);
    assert.equal(read(), SEEDED);
    upstream('phone');
    SshConfig.setHost(host, 'fork');
    selected[0](null);
    assert.equal(read(), SEEDED);
  } finally {
    Module._load = realLoad;
  }
});

test('rename leaves the upstream device alias', () => {
  writeSeed();
  const main = open('twindesk-ryzen9');
  connect(main.peer, '10.9.9.9');
  main.client.rename('twindesk-mini');
  assert.equal(fs.existsSync(knownPath('alexfoxtm-twindesk-ryzen9')), false);
  assert.match(read(), /Host twindesk-ryzen9\n {2}HostName 10\.0\.0\.21/);
  assert.equal(hasHost('alexfoxtm-twindesk-ryzen9'), false);
  assert.equal(hasHost('alexfoxtm-twindesk-mini'), true);
  at('alexfoxtm-twindesk', '10.9.9.9');
  upstream('rename');
});

test('the terminal row shows both reach commands', () => {
  const { termMeshView } = require('../../shared/term-mesh.js');
  const namesFor = (scope) => ({
    nick: (id) => (id === 'self1' ? 'studio' : ''),
    alias: (id, name) => SshConfig.aliasFor(id === 'self1' ? 'studio' : name, id, scope),
  });
  const input = {
    selfId: 'self1', selfName: 'Studio', devices: () => [{ id: 'peer', name: 'Ryzen', os: 'win', connected: true }],
    consent: { get: (_id, feature, dir) => feature === 'terminal' && dir === 'in' }, unit: () => ({ ready: true, why: '' }),
  };
  const forkView = termMeshView({ ...input, names: namesFor('fork') });
  const winView = termMeshView({ ...input, names: namesFor('upstream') });
  assert.equal(forkView.me.reach.mac, 'alexfoxtm-twindesk-studio');
  assert.equal(forkView.me.reach.other, 'twindesk-studio');
  assert.deepEqual(winView.me.reach, forkView.me.reach);
  assert.equal(forkView.devices[0].alias, 'alexfoxtm-twindesk-ryzen');
  assert.equal(winView.devices[0].alias, 'twindesk-ryzen');
  const source = fs.readFileSync(path.join(root, 'shared/ui-term-mesh.js'), 'utf8');
  const show = (view) => {
    const rows = [], els = [];
    const node = (opts = {}) => ({ opts, hidden: false, classList: { add() {} }, append() {}, setAttribute() {}, querySelector() { return this; }, replaceChildren() {} });
    const context = {
      console, window: {}, setTimeout() {},
      localStorage: { getItem: (key) => (key === 'td.termmesh.open' ? '["into"]' : null), setItem() {} },
      I18n: { t: (key, vars) => String(key).replace(/\{(\w+)\}/g, (m, name) => (vars && Object.hasOwn(vars, name) ? String(vars[name]) : m)) },
      UI: {
        api: { termMesh() {}, setConsent() {} },
        el: (_tag, opts) => { const n = node(opts); els.push(n); return n; },
        card: () => node(), button: () => ({ setAttribute() {} }),
        row: (_title, hint) => { rows.push(hint); return node(); },
      },
    };
    vm.runInContext(source, vm.createContext(context));
    context.window.TermMesh.create().render(view);
    const hint = rows.find((text) => String(text).includes('The others reach this computer'));
    assert.match(hint, /ssh alexfoxtm-twindesk-studio/);
    assert.match(hint, /ssh twindesk-studio/);
    assert.deepEqual(els.filter((n) => n.opts.class === 'sf-dev-os').map((n) => n.opts.text), ['ssh ' + view.devices[0].alias]);
  };
  show(forkView);
  show(winView);
});

test('a late close keeps the replacement fork entry', () => {
  writeSeed();
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fork-ssh-cert-'));
  const keyPath = path.join(certDir, 'k.pem');
  const certPath = path.join(certDir, 'c.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '1', '-subj', '/CN=Test'], { stdio: 'ignore' });
  const saved = { TWINDESK_NO_FX2: process.env.TWINDESK_NO_FX2, TWINDESK_NO_IL: process.env.TWINDESK_NO_IL };
  process.env.TWINDESK_NO_FX2 = process.env.TWINDESK_NO_IL = '1';
  const { Server } = require('../server.js');
  const { Peer } = require('../peer.js');
  const raw = new Server({ keyPem: fs.readFileSync(keyPath, 'utf8'), certPem: fs.readFileSync(certPath, 'utf8') }, { hold: true });
  const link = Object.assign(new EventEmitter(), { poke() {} });
  let peer;
  try { peer = new Peer(raw, link); }
  finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  const ssh = new SshClient(peer, () => ({ terminal: { connectPc: true } }));
  const socket = (address) => {
    const ctx = { authed: false, address, transport: 'wifi', os: P.OS.WIN, released: false, connectedAt: Date.now(), lastRx: Date.now() };
    ctx.ws = { readyState: 1, OPEN: 1, address, transport: 'ip', lastRx: ctx.lastRx, ctx, send() {}, close() { ctx.ws.closeAsked = true; }, terminate() {} };
    return ctx;
  };
  try {
    const older = socket('10.5.5.1');
    const newer = socket('10.5.5.2');
    raw.sockets.add(older);
    raw.authenticate(older, { deviceId: 'dev-a', name: 'Alpha', os: P.OS.WIN }, { t: P.T.WELCOME });
    raw.emit('message', { t: P.T.SSH_INFO, ...INFO }, older);
    raw.sockets.add(newer);
    raw.authenticate(newer, { deviceId: 'dev-b', name: 'Beta', os: P.OS.WIN }, { t: P.T.WELCOME });
    assert.equal(older.ws.closeAsked, true);
    raw.emit('message', { t: P.T.SSH_INFO, ...INFO }, newer);
    const pin = fs.readFileSync(directPath, 'utf8');
    raw._onSocketClose(older.ws, 1000, Buffer.from('replaced'));
    assert.equal(raw.current, newer);
    assert.equal(ssh.status.ready, true);
    assert.equal(ssh.status.why, null);
    at('alexfoxtm-twindesk', '10.5.5.2');
    assert.equal(fs.readFileSync(directPath, 'utf8'), pin);
    upstream('replaced', false);
  } finally {
    raw.close();
    fs.rmSync(certDir, { recursive: true, force: true });
  }
});

test('an unselected same-name device leaves the selected pin', () => {
  writeSeed();
  let selected = 'b';
  const a = open('twindesk-studio', () => selected === 'a');
  const b = open('twindesk-studio', () => selected === 'b');
  connect(a.peer, '10.4.4.1');
  connect(b.peer, '10.4.4.2');
  const alias = 'alexfoxtm-twindesk-studio';
  const pinFile = knownPath(alias);
  const pinned = fs.readFileSync(pinFile, 'utf8');
  at(alias, '10.4.4.2');
  at('alexfoxtm-twindesk', '10.4.4.2');
  a.peer.emit('closed');
  assert.equal(a.client.status.ready, false);
  assert.equal(b.client.status.ready, true);
  at(alias, '10.4.4.2');
  at('alexfoxtm-twindesk', '10.4.4.2');
  assert.equal(fs.readFileSync(pinFile, 'utf8'), pinned);
  upstream('same-name');
  b.peer.emit('closed');
  assert.equal(hasHost(alias) || hasHost('alexfoxtm-twindesk'), false);
  assert.equal(fs.existsSync(pinFile), false);
});

test('reselecting retries a failed fork install', () => {
  writeSeed();
  let selected = 'a';
  const a = open('twindesk-ryzen9', () => selected === 'a');
  const b = open('twindesk-mini', () => selected === 'b');
  connect(a.peer, '10.1.1.1');
  connect(b.peer, '10.2.2.2');
  const bKnown = knownPath('alexfoxtm-twindesk-mini');
  locked(bKnown, 0o400, () => {
    selected = 'b';
    const failed = captureError(() => b.client.takeDefault());
    assert.equal(hasHost('alexfoxtm-twindesk'), false);
    assert.equal(b.client.status.ready, false);
    assert.match(b.client.status.why, /EACCES/);
    at('alexfoxtm-twindesk-ryzen9', '10.1.1.1');
    assert.ok(failed.some((line) => line.includes('could not install alexfoxtm-twindesk')));
    fs.chmodSync(bKnown, 0o600);
    selected = 'a';
    a.client.takeDefault();
    at('alexfoxtm-twindesk', '10.1.1.1');
    selected = 'b';
    b.client.takeDefault();
    assert.equal(b.client.status.ready, true);
    assert.equal(b.client.status.why, null);
    at('alexfoxtm-twindesk', '10.2.2.2');
    assert.ok(fs.readFileSync(bKnown, 'utf8').includes(KEYLINE));
    assert.equal(a.client.status.ready, true);
    upstream('reselect');
  });
});

test('same-name devices keep their own pin files', () => {
  writeSeed();
  let selected = 'a';
  const a = open('twindesk-studio', () => selected === 'a', 'studio-aaa');
  const b = open('twindesk-studio', () => selected === 'b', 'studio-aaab');
  const alias = 'alexfoxtm-twindesk-studio';
  const legacy = knownPath(alias);
  const keyB = KEYLINE.replace('000000', '00000B');
  fs.writeFileSync(legacy, 'build-116\n', { mode: 0o600 });
  connect(a.peer, '10.4.4.1');
  connect(b.peer, '10.4.4.2', keyB);
  const pinA = a.client.known;
  const pinB = b.client.known;
  const bytes = (file) => fs.readFileSync(file);
  const aBytes = bytes(pinA);
  const bBytes = bytes(pinB);
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'build-116\n');
  assert.equal(path.basename(pinA), 'alexfoxtm_twindesk_known_hosts-alexfoxtm-twindesk-studio--id-studio-aaa');
  assert.equal(path.basename(pinB), 'alexfoxtm_twindesk_known_hosts-alexfoxtm-twindesk-studio--id-studio-aaab');
  assert.equal(aBytes.equals(bBytes), false);
  assert.equal(knownFile(alias), pinB);
  assert.equal(knownFile('alexfoxtm-twindesk'), pinA);
  b.peer.emit('closed');
  assert.equal(bytes(pinA).equals(aBytes), true);
  assert.equal(fs.existsSync(pinB), false);
  connect(b.peer, '10.4.4.2', keyB);
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'build-116\n');
  assert.equal(bytes(pinA).equals(aBytes), true);
  b.client.rename('twindesk-mini');
  assert.equal(fs.existsSync(pinB), false);
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'build-116\n');
  const pinB2 = b.client.known;
  assert.equal(bytes(pinA).equals(aBytes), true);
  assert.equal(knownFile('alexfoxtm-twindesk-mini'), pinB2);
  assert.equal(knownFile('alexfoxtm-twindesk'), pinA);
  selected = 'b';
  b.client.takeDefault();
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'build-116\n');
  assert.equal(bytes(pinA).equals(aBytes), true);
  assert.equal(knownFile('alexfoxtm-twindesk'), pinB2);
  assert.equal(knownFile('alexfoxtm-twindesk-mini'), pinB2);
  const bSelected = bytes(pinB2);
  selected = 'a';
  a.client.takeDefault();
  assert.equal(bytes(pinB2).equals(bSelected), true);
  assert.equal(knownFile(alias), pinA);
  assert.equal(knownFile('alexfoxtm-twindesk'), pinA);
  a.peer.emit('closed');
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'build-116\n');
  assert.equal(bytes(pinB2).equals(bSelected), true);
  upstream('own pins');
});

test('an unsafe device id never shares a pin or a macshare file', () => {
  writeSeed();
  const a = open('twindesk-studio', () => true, 'aa/1');
  const b = open('twindesk-studio', () => false, 'aa/2');
  const keyB = KEYLINE.replace('000000', '00000C');
  connect(a.peer, '10.4.4.1');
  connect(b.peer, '10.4.4.2', keyB);
  const hex = (id) => {
    let out = '';
    for (let i = 0; i < id.length; i++) out += id.charCodeAt(i).toString(16).padStart(4, '0');
    return out;
  };
  assert.equal(path.basename(a.client.known), `alexfoxtm_twindesk_known_hosts-alexfoxtm-twindesk-studio--hex-${hex('aa/1')}`);
  assert.equal(path.basename(b.client.known), `alexfoxtm_twindesk_known_hosts-alexfoxtm-twindesk-studio--hex-${hex('aa/2')}`);
  const aBytes = fs.readFileSync(a.client.known);
  assert.equal(aBytes.equals(fs.readFileSync(b.client.known)), false);
  assert.ok(blockBody(read(), 'alexfoxtm-twindesk-studio').includes(path.basename(b.client.known)));
  b.peer.emit('closed');
  assert.equal(fs.readFileSync(a.client.known).equals(aBytes), true);
  assert.equal(fs.existsSync(b.client.known), false);
  upstream('unsafe id');
});

test('device ids that differ only in case keep different pins', () => {
  writeSeed();
  const a = open('twindesk-studio', () => true, 'DeskA');
  const b = open('twindesk-studio', () => false, 'deska');
  assert.notEqual(path.basename(a.client.known).toLowerCase(), path.basename(b.client.known).toLowerCase());
  const keyB = KEYLINE.replace('000000', '00000D');
  connect(a.peer, '10.4.4.1');
  const aBytes = fs.readFileSync(a.client.known);
  connect(b.peer, '10.4.4.2', keyB);
  const bBytes = fs.readFileSync(b.client.known);
  assert.equal(aBytes.equals(bBytes), false);
  assert.equal(fs.readFileSync(a.client.known).equals(aBytes), true);
  assert.equal(knownFile('alexfoxtm-twindesk-studio'), b.client.known);
  assert.equal(knownFile('alexfoxtm-twindesk'), a.client.known);
  b.peer.emit('closed');
  assert.equal(fs.readFileSync(a.client.known).equals(aBytes), true);
  assert.equal(fs.existsSync(b.client.known), false);
  connect(b.peer, '10.4.4.2', keyB);
  const bAgain = fs.readFileSync(b.client.known);
  a.peer.emit('closed');
  assert.equal(fs.readFileSync(b.client.known).equals(bAgain), true);
  assert.equal(fs.existsSync(a.client.known), false);
  b.peer.emit('closed');
  upstream('case ids');
});

test('a failed config write leaves the alias-only pin in place', () => {
  writeSeed();
  const alias = 'alexfoxtm-twindesk-studio';
  const legacy = knownPath(alias);
  const host = {
    address: '10.4.4.1', port: 22, user: 'alex',
    identityFile: path.join(sshDir, 'alexfoxtm_twindesk_ed25519'), knownHostsFile: legacy,
  };
  fs.writeFileSync(legacy, 'build-116\n', { mode: 0o600 });
  SshConfig.setHost(host, alias);
  SshConfig.setHost(host, 'fork');
  assert.equal(knownFile(alias), legacy);
  assert.equal(knownFile('alexfoxtm-twindesk'), legacy);
  const before = fs.readFileSync(configPath);
  const unit = open('twindesk-studio', () => true, 'device-1');
  locked(configPath, 0o400, () => {
    captureError(() => connect(unit.peer, '10.4.4.1'));
    assert.equal(unit.client.status.ready, false);
    assert.equal(fs.readFileSync(configPath).equals(before), true);
    assert.equal(fs.existsSync(legacy), true);
    assert.equal(fs.existsSync(knownFile(alias)), true);
    assert.equal(fs.existsSync(knownFile('alexfoxtm-twindesk')), true);
  });
  connect(unit.peer, '10.4.4.1');
  assert.equal(unit.client.status.ready, true);
  assert.equal(knownFile(alias), unit.client.known);
  assert.equal(knownFile('alexfoxtm-twindesk'), unit.client.known);
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'build-116\n');
  assert.equal(fs.existsSync(unit.client.known), true);
  unit.peer.emit('closed');
  upstream('readonly config', false);
});

test('a rename before the first reply leaves the read-only config pin in place', () => {
  writeSeed();
  const alias = 'alexfoxtm-twindesk-studio';
  const legacy = knownPath(alias);
  const host = {
    address: '10.4.4.1', port: 22, user: 'alex',
    identityFile: path.join(sshDir, 'alexfoxtm_twindesk_ed25519'), knownHostsFile: legacy,
  };
  fs.writeFileSync(legacy, 'build-116\n', { mode: 0o600 });
  SshConfig.setHost(host, alias);
  SshConfig.setHost(host, 'fork');
  const before = fs.readFileSync(configPath);
  const unit = open('twindesk-studio', () => true, 'device-1');
  locked(configPath, 0o400, () => {
    captureError(() => unit.client.rename('twindesk-mini'));
    assert.equal(fs.readFileSync(configPath).equals(before), true);
    assert.equal(knownFile(alias), legacy);
    assert.equal(knownFile('alexfoxtm-twindesk'), legacy);
    assert.equal(fs.existsSync(legacy), true);
    assert.equal(fs.readFileSync(legacy, 'utf8'), 'build-116\n');
  });
});

test('an unselected reconnect keeps the pin the default block still names', () => {
  writeSeed();
  const alias = 'alexfoxtm-twindesk-studio';
  const legacy = knownPath(alias);
  const host = {
    address: '10.4.4.1', port: 22, user: 'alex',
    identityFile: path.join(sshDir, 'alexfoxtm_twindesk_ed25519'), knownHostsFile: legacy,
  };
  fs.writeFileSync(legacy, 'build-116\n', { mode: 0o600 });
  SshConfig.setHost(host, alias);
  SshConfig.setHost(host, 'fork');
  let selected = false;
  const unit = open('twindesk-studio', () => selected, 'device-1');
  connect(unit.peer, '10.4.4.1');
  assert.equal(unit.client.status.ready, true);
  assert.equal(knownFile(alias), unit.client.known);
  assert.equal(knownFile('alexfoxtm-twindesk'), legacy);
  assert.equal(fs.existsSync(legacy), true);
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'build-116\n');
  selected = true;
  unit.client.takeDefault();
  assert.equal(knownFile(alias), unit.client.known);
  assert.equal(knownFile('alexfoxtm-twindesk'), unit.client.known);
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'build-116\n');
  unit.peer.emit('closed');
  upstream('unselected reconnect', false);
});

test('a failed clear does not reinstall ssh entries while the switch is off', () => {
  writeSeed();
  const unit = open('twindesk-studio', () => true, 'device-1');
  connect(unit.peer, '10.4.4.1');
  const pin = unit.client.known;
  const before = fs.readFileSync(configPath);
  locked(configPath, 0o400, () => {
    captureError(() => unit.client.takeDefault());
    captureError(() => off(unit));
    assert.equal(unit.client.enabled, false);
    assert.equal(unit.client.status.ready, false);
    assert.equal(fs.readFileSync(configPath).equals(before), true);
    assert.equal(fs.existsSync(pin), true);
  });
  captureError(() => unit.client.rename('twindesk-mini'));
  captureError(() => unit.client.takeDefault());
  assert.equal(unit.client.enabled, false);
  assert.equal(unit.client.status.ready, false);
  assert.equal(hasHost('alexfoxtm-twindesk-mini'), false);
  assert.equal(fs.existsSync(unit.client.known), false);
  assert.equal(read().includes(path.basename(unit.client.known)), false);
  upstream('failed clear');
});
