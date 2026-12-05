// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device SSH on the Mac fork writes and removes only alexfoxtm-twindesk names.
// A temp HOME holds a pre-existing Host twindesk block, Host twindesk-<name> blocks for the same
// nicknames as the fork devices, and macshare_* files; the real ~/.ssh is not used. After every
// change those bytes are compared, not only checked for absence.
// The unscoped setHost path (Windows and Linux) still owns Host twindesk.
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
const prevHome = process.env.HOME;
const prevProfile = process.env.USERPROFILE;
process.env.HOME = home;
process.env.USERPROFILE = home;

after(() => {
  fs.rmSync(home, { recursive: true, force: true });
  if (prevHome === undefined) delete process.env.HOME;
  else process.env.HOME = prevHome;
  if (prevProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = prevProfile;
});

const P = require('../../shared/protocol.js');
const SshConfig = require('../../shared/sshconfig.js');
const { termNames } = require('../../shared/term-names.js');
const { SshClient } = require('../ssh-client.js');

const sshDir = path.join(home, '.ssh');
const configPath = path.join(sshDir, 'config');
const KEYLINE = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIForkIsolationTestKey000000';
const UPSTREAM = [
  '# >>> twindesk (managed by TwinDesk, do not edit)',
  'Host twindesk',
  '  HostName 10.0.0.2',
  '  Port 22',
  '  User upstream',
  '# <<< twindesk',
].join('\n');
const MACSHARE = {
  macshare_ed25519: 'upstream-private\n',
  'macshare_ed25519.pub': 'upstream-public\n',
  macshare_known_hosts: 'twindesk ssh-ed25519 AAAAUPSTREAM\n',
  'macshare_known_hosts-twindesk-ryzen9': 'keep-ryzen9\n',
  'macshare_known_hosts-twindesk-mini': 'keep-mini\n',
};
const DIRECT_KNOWN = 'already-there\n';
const DEVICES = [
  ['twindesk-ryzen9', '10.0.0.21'],
  ['twindesk-mini', '10.0.0.22'],
  ['twindesk-air', '10.0.0.23'],
  ['twindesk-idle', '10.0.0.24'],
  ['twindesk-ble', '10.0.0.25'],
  ['twindesk-keep', '10.0.0.26'],
  ['twindesk-drop', '10.0.0.27'],
  ['twindesk-lab', '10.0.0.28'],
];

function deviceBlock(alias, address) {
  return [
    `# >>> ${alias} (managed by TwinDesk, do not edit)`,
    `Host ${alias}`,
    `  HostName ${address}`,
    `  Port 22`,
    `  User upstream`,
    `# <<< ${alias} (end)`,
  ].join('\n');
}

const SEEDED = `Host work\n  HostName w.example\n\n${UPSTREAM}\n\n${DEVICES.map(([alias, address]) => deviceBlock(alias, address)).join('\n\n')}\n`;
const BASE_HOSTS = ['Host work', 'Host twindesk', ...DEVICES.map(([alias]) => `Host ${alias}`)];
let seededText = SEEDED;

function read() {
  return fs.readFileSync(configPath, 'utf8');
}

function lineAt(text, line, from) {
  let at = from;
  while (at >= 0) {
    at = text.indexOf(line, at);
    if (at < 0) return -1;
    const after = text[at + line.length];
    if (after === undefined || after === '\n' || after === '\r') return at;
    at += line.length;
  }
  return -1;
}

// Fork blocks are appended around the seeded file. What remains must match it byte for byte.
function withoutFork(text) {
  let out = text;
  for (let guard = 0; guard < 20; guard++) {
    const start = out.indexOf('# >>> alexfoxtm-twindesk');
    if (start < 0) return out;
    const beginLineEnd = out.indexOf('\n', start);
    const beginLine = out.slice(start, beginLineEnd < 0 ? out.length : beginLineEnd);
    const alias = beginLine.slice('# >>> '.length).split(' (')[0];
    const endLine = alias === 'alexfoxtm-twindesk' ? '# <<< alexfoxtm-twindesk' : `# <<< ${alias} (end)`;
    const end = lineAt(out, endLine, start);
    if (end < 0) return out;
    let a = start;
    if (out[a - 1] === '\n' && out[a - 2] === '\n') a--;
    let b = end + endLine.length;
    if (out[b] === '\r') b++;
    if (out[b] === '\n') b++;
    out = out.slice(0, a) + out.slice(b);
  }
  return out;
}

function hosts(text) {
  return text.split('\n').filter((line) => line.startsWith('Host '));
}

function blockBody(text, host) {
  const needle = `Host ${host}\n`;
  const at = text.indexOf(needle);
  assert.ok(at >= 0, `missing ${needle.trim()}`);
  const rest = text.slice(at + needle.length);
  const end = rest.indexOf('\n# <<<');
  assert.ok(end > 0, `no end marker after ${host}`);
  return rest.slice(0, end);
}

function assertUpstream(label) {
  assert.equal(withoutFork(read()), seededText, `${label}: upstream config`);
  assert.equal(fs.existsSync(path.join(sshDir, 'config.before-twindesk')), false, `${label}: upstream backup`);
  for (const [name, body] of Object.entries(MACSHARE)) {
    assert.equal(fs.readFileSync(path.join(sshDir, name), 'utf8'), body, `${label}: ${name}`);
  }
  const extras = fs.readdirSync(sshDir).filter((name) => name.startsWith('macshare') && !Object.hasOwn(MACSHARE, name));
  assert.deepEqual(extras, [], `${label}: new macshare file`);
}

function writeSeed() {
  fs.rmSync(sshDir, { recursive: true, force: true });
  fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(configPath, SEEDED);
  seededText = SEEDED;
  for (const [name, body] of Object.entries(MACSHARE)) fs.writeFileSync(path.join(sshDir, name), body, { mode: 0o600 });
  fs.writeFileSync(path.join(sshDir, 'alexfoxtm_twindesk_known_hosts'), DIRECT_KNOWN, { mode: 0o600 });
}

function assertDirectFileUntouched(label) {
  assert.equal(fs.readFileSync(path.join(sshDir, 'alexfoxtm_twindesk_known_hosts'), 'utf8'), DIRECT_KNOWN, `${label}: direct known_hosts`);
}

function knownPath(alias) {
  return path.join(sshDir, `alexfoxtm_twindesk_known_hosts-${alias}`);
}

function assertForkKnown(file, labels) {
  const text = fs.readFileSync(file, 'utf8');
  for (const label of labels) assert.ok(text.includes(`${label} ${KEYLINE}`), `${file}\n${text}`);
  for (const line of text.split('\n').filter(Boolean)) assert.ok(line.startsWith('alexfoxtm-twindesk'), line);
  assert.equal(text.split('\n').some((line) => line.startsWith('twindesk ')), false, text);
}

function assertForkBlock(host, knownFile) {
  const body = blockBody(read(), host);
  assert.match(body, /HostName 10\.9\.9\.9/);
  assert.match(body, /User alex/);
  assert.match(body, /alexfoxtm_twindesk_ed25519/);
  assert.equal(body.includes('macshare'), false, body);
  assert.ok(body.includes(path.basename(knownFile)), body);
}

function server() {
  const peer = new EventEmitter();
  peer.current = { transport: 'wifi' };
  peer.sendToClient = () => {};
  return peer;
}

function connect(peer, address = '10.9.9.9') {
  peer.emit(`t:${P.T.SSH_INFO}`, {
    enabled: true,
    user: 'alex',
    port: 22,
    hostKeys: [KEYLINE],
  }, { transport: 'wifi', address });
}

test('fork multi-device SSH leaves upstream Host twindesk and macshare files untouched', () => {
    writeSeed();
    const seeded = read();
    assert.equal(seeded, SEEDED);

    let on = true;
    const selected = server();
    const main = new SshClient(selected, () => ({ terminal: { connectPc: true } }), {
      alias: 'twindesk-ryzen9',
      isDefault: () => true,
      enabled: () => on,
    });
    main.takeDefault();
    assert.equal(read(), seeded, 'takeDefault while disconnected rewrote ~/.ssh/config');
    assertUpstream('disconnected takeDefault');
    assertDirectFileUntouched('disconnected takeDefault');

    connect(selected);
    assert.equal(main.status.ready, true);
    assert.equal(main.view.alias, 'alexfoxtm-twindesk-ryzen9');
    assert.equal(main.view.forkAlias, 'alexfoxtm-twindesk');
    assert.equal(main.view.upstreamAlias, 'twindesk');
    assert.deepEqual(hosts(read()), [...BASE_HOSTS, 'Host alexfoxtm-twindesk-ryzen9', 'Host alexfoxtm-twindesk']);
    const ryzenKnown = knownPath('alexfoxtm-twindesk-ryzen9');
    assertForkKnown(ryzenKnown, ['alexfoxtm-twindesk-ryzen9', 'alexfoxtm-twindesk']);
    assertForkBlock('alexfoxtm-twindesk-ryzen9', ryzenKnown);
    assertForkBlock('alexfoxtm-twindesk', ryzenKnown);
    assertUpstream('connect');
    assertDirectFileUntouched('connect');

    main.takeDefault();
    assert.equal(main.view.alias, 'alexfoxtm-twindesk-ryzen9');
    assertForkBlock('alexfoxtm-twindesk', ryzenKnown);
    assertUpstream('takeDefault');
    assertDirectFileUntouched('takeDefault');

    main.rename('twindesk-mini');
    assert.equal(main.view.alias, 'alexfoxtm-twindesk-mini');
    assert.equal(fs.existsSync(ryzenKnown), false, 'old fork known_hosts removed');
    const miniKnown = knownPath('alexfoxtm-twindesk-mini');
    assertForkKnown(miniKnown, ['alexfoxtm-twindesk-mini', 'alexfoxtm-twindesk']);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-ryzen9'), false);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-mini'), true);
    assertForkBlock('alexfoxtm-twindesk', miniKnown);
    assertUpstream('rename');
    assertDirectFileUntouched('rename');

    on = false;
    main.applySettings();
    assert.equal(main.status.ready, false);
    assert.deepEqual(hosts(read()), BASE_HOSTS);
    assert.equal(fs.existsSync(miniKnown), false, 'fork known_hosts left behind after clear');
    assert.equal(read().includes('alexfoxtm-twindesk'), false);
    assertUpstream('clear');
    assertDirectFileUntouched('clear');

    let airOn = true;
    const airPeer = server();
    const air = new SshClient(airPeer, () => ({ terminal: { connectPc: true } }), {
      alias: 'twindesk-air',
      isDefault: () => false,
      enabled: () => airOn,
    });
    connect(airPeer);
    assert.equal(air.view.alias, 'alexfoxtm-twindesk-air');
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-air'), true);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), false, 'a device that is not selected replaced the default alias');
    assertUpstream('non-default connect');
    air.takeDefault();
    const airKnown = knownPath('alexfoxtm-twindesk-air');
    assertForkKnown(airKnown, ['alexfoxtm-twindesk-air', 'alexfoxtm-twindesk']);
    assertForkBlock('alexfoxtm-twindesk', airKnown);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-air'), true);
    assertUpstream('non-default takeDefault');

    const idlePeer = server();
    const idle = new SshClient(idlePeer, () => ({ terminal: { connectPc: true } }), {
      alias: 'twindesk-idle',
      isDefault: () => true,
      enabled: () => true,
    });
    idle.takeDefault();
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), false, 'selecting a device that is not ready left the default alias');
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-air'), true);
    assert.equal(fs.existsSync(airKnown), true);
    assertUpstream('not-ready selection');
    assertDirectFileUntouched('not-ready selection');

    const blePeer = server();
    let bleOn = true;
    const ble = new SshClient(blePeer, () => ({ terminal: { connectPc: true } }), {
      alias: 'twindesk-ble',
      isDefault: () => true,
      enabled: () => bleOn,
    });
    connect(blePeer);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-ble'), true);
    blePeer.emit(`t:${P.T.SSH_INFO}`, { enabled: true, user: 'alex', port: 22, hostKeys: [KEYLINE] }, { transport: 'ble', address: '127.0.0.1' });
    assert.equal(ble.status.why, 'bluetooth');
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), false);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-ble'), false);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-air'), true, 'bluetooth clear removed another device');
    assertUpstream('bluetooth');
    assertDirectFileUntouched('bluetooth');
    bleOn = false;
    ble.applySettings();
    assert.equal(fs.existsSync(knownPath('alexfoxtm-twindesk-ble')), false);

    let directOn = true;
    const directPeer = server();
    const direct = new SshClient(directPeer, () => ({ terminal: { connectPc: directOn } }));
    connect(directPeer);
    assert.equal(direct.view.alias, 'alexfoxtm-twindesk');
    assert.equal(direct.status.ready, true);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), true);
    assert.deepEqual(
      hosts(read()).filter((line) => line.startsWith('Host alexfoxtm-twindesk-')),
      ['Host alexfoxtm-twindesk-air'],
    );
    const directKnown = path.join(sshDir, 'alexfoxtm_twindesk_known_hosts');
    assert.equal(fs.readFileSync(directKnown, 'utf8'), `alexfoxtm-twindesk ${KEYLINE}\n`);
    assertForkBlock('alexfoxtm-twindesk', directKnown);
    assertUpstream('direct connect');
    directOn = false;
    direct.applySettings();
    assert.equal(fs.existsSync(directKnown), false);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), false);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-air'), true, 'direct clear removed a mesh device');
    assertUpstream('direct clear');

    airOn = false;
    air.applySettings();
    assert.equal(fs.existsSync(airKnown), false);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-air'), false);
    assert.deepEqual(hosts(read()), BASE_HOSTS);
    assertUpstream('mesh device clear');

    let keepOn = true;
    const keepPeer = server();
    const keep = new SshClient(keepPeer, () => ({ terminal: { connectPc: true } }), {
      alias: 'twindesk-keep',
      isDefault: () => true,
      enabled: () => keepOn,
    });
    connect(keepPeer);
    let dropOn = true;
    const dropPeer = server();
    const drop = new SshClient(dropPeer, () => ({ terminal: { connectPc: true } }), {
      alias: 'twindesk-drop',
      isDefault: () => false,
      enabled: () => dropOn,
    });
    connect(dropPeer);
    dropOn = false;
    drop.applySettings();
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-drop'), false);
    assert.equal(fs.existsSync(knownPath('alexfoxtm-twindesk-drop')), false);
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-keep'), true, 'clearing another device removed this one');
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), true, 'clearing a device that is not selected removed the default alias');
    assert.equal(fs.existsSync(knownPath('alexfoxtm-twindesk-keep')), true);
    assertUpstream('clear one device');
    keepOn = false;
    keep.applySettings();
    assert.deepEqual(hosts(read()), BASE_HOSTS);
    assert.equal(fs.existsSync(knownPath('alexfoxtm-twindesk-keep')), false);
    assertUpstream('clear selected device');

    fs.writeFileSync(configPath, 'Host work\n  HostName w.example\n');
    const plain = { address: '10.1.1.1', port: 22, user: 'me', identityFile: '/k', knownHostsFile: '/kh' };
    SshConfig.setHost(plain);
    assert.match(read(), /Host twindesk\n {2}HostName 10\.1\.1\.1/);
    assert.ok(read().startsWith('Host work\n  HostName w.example\n'));
    SshConfig.setHost({ ...plain, address: '10.1.1.2' }, 'twindesk-ryzen9');
    assert.match(read(), /Host twindesk-ryzen9\n {2}HostName 10\.1\.1\.2/);
    assert.match(read(), /Host twindesk\n {2}HostName 10\.1\.1\.1/);
    SshConfig.setHost(null, 'twindesk-ryzen9');
    assert.equal(read().includes('twindesk-ryzen9'), false);
    assert.match(read(), /Host twindesk\n {2}HostName 10\.1\.1\.1/);
    SshConfig.setHost(null);
    assert.equal(read().includes('Host twindesk\n'), false);
    assert.ok(read().startsWith('Host work\n  HostName w.example\n'));

    const bus = () => {
      const emitter = new EventEmitter();
      emitter.onPeer = () => {};
      return emitter;
    };
    const names = (scope) => {
      const opts = {
        bus: bus(),
        mesh: { peers: () => [] },
        selfId: 'me',
        settings: () => ({}),
        save() {},
        isPhone: () => false,
        names: () => ({ peer: 'Ryzen9' }),
      };
      if (scope) opts.scope = scope;
      return termNames(opts);
    };
    assert.equal(names('fork').alias('peer', 'Ryzen9'), 'alexfoxtm-twindesk-ryzen9');
    assert.equal(names().alias('peer', 'Ryzen9'), 'twindesk-ryzen9');
    assert.equal(SshConfig.aliasFor('Ryzen9', 'x', 'fork'), 'alexfoxtm-twindesk-ryzen9');
    assert.equal(SshConfig.aliasFor('Ryzen9', 'x'), 'twindesk-ryzen9');
});

function captureError(fn) {
  const lines = [];
  const orig = console.error;
  console.error = (...args) => { lines.push(args.map((part) => String(part)).join(' ')); };
  try { fn(); }
  finally { console.error = orig; }
  return lines;
}

function chmodBack(file) {
  try { if (fs.existsSync(file)) fs.chmodSync(file, 0o600); } catch { /* already gone */ }
}

test('setHost does not replace an unreadable ssh config', () => {
  writeSeed();
  const original = fs.readFileSync(configPath);
  const forkBackup = `${configPath}.before-alexfoxtm-twindesk`;
  const upstreamBackup = `${configPath}.before-twindesk`;
  fs.writeFileSync(forkBackup, 'fork-backup\n');
  try {
    fs.chmodSync(configPath, 0o200);
    assert.throws(
      () => SshConfig.setHost({ address: '10.9.9.9', port: 22, user: 'alex', identityFile: '/k', knownHostsFile: '/kh' }, 'fork'),
      (err) => err && err.code === 'EACCES',
    );
    fs.chmodSync(configPath, 0o600);
    assert.equal(fs.readFileSync(configPath).equals(original), true, 'fork setHost overwrote an unreadable config');
    assert.equal(fs.readFileSync(forkBackup, 'utf8'), 'fork-backup\n');
    assertUpstream('unreadable fork setHost');

    fs.chmodSync(configPath, 0o200);
    assert.throws(
      () => SshConfig.setHost({ address: '10.8.8.8', port: 22, user: 'me', identityFile: '/k', knownHostsFile: '/kh' }),
      (err) => err && err.code === 'EACCES',
    );
    fs.chmodSync(configPath, 0o600);
    assert.equal(fs.readFileSync(configPath).equals(original), true, 'unscoped setHost overwrote an unreadable config');

    SshConfig.setHost({ address: '10.9.9.9', port: 22, user: 'alex', identityFile: '/k', knownHostsFile: '/kh' }, 'fork');
    assert.equal(withoutFork(read()), SEEDED, 'a readable fork write changed upstream bytes');
    assert.ok(read().includes('Host alexfoxtm-twindesk\n'));

    fs.rmSync(configPath);
    SshConfig.setHost({ address: '10.7.7.7', port: 22, user: 'alex', identityFile: '/k', knownHostsFile: '/kh' }, 'fork');
    assert.match(read(), /Host alexfoxtm-twindesk\n {2}HostName 10\.7\.7\.7/);
    assert.equal(fs.existsSync(upstreamBackup), false);
  } finally {
    chmodBack(configPath);
  }
});

test('takeDefault clears the fork default when the pin file cannot be written', () => {
  writeSeed();
  let aDefault = true;
  const aPeer = server();
  const a = new SshClient(aPeer, () => ({ terminal: { connectPc: true } }), {
    alias: 'twindesk-ryzen9',
    isDefault: () => aDefault,
    enabled: () => true,
  });
  connect(aPeer, '10.1.1.1');
  const bPeer = server();
  const b = new SshClient(bPeer, () => ({ terminal: { connectPc: true } }), {
    alias: 'twindesk-mini',
    isDefault: () => false,
    enabled: () => true,
  });
  connect(bPeer, '10.2.2.2');
  const bKnown = knownPath('alexfoxtm-twindesk-mini');
  const pin = fs.readFileSync(bKnown, 'utf8');
  fs.chmodSync(bKnown, 0o400);
  let changes = 0;
  b.on('change', () => { changes += 1; });
  try {
    const logged = captureError(() => b.takeDefault());
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), false, 'failed takeDefault left the previous computer as ssh alexfoxtm-twindesk');
    assert.match(blockBody(read(), 'alexfoxtm-twindesk-ryzen9'), /HostName 10\.1\.1\.1/);
    assert.match(blockBody(read(), 'alexfoxtm-twindesk-mini'), /HostName 10\.2\.2\.2/);
    assert.equal(fs.readFileSync(bKnown, 'utf8'), pin, 'failed pin write changed the known_hosts file');
    assert.equal(a.status.ready, true);
    assert.equal(b.status.ready, false);
    assert.match(b.status.why, /EACCES/);
    assert.equal(changes, 1);
    assert.ok(logged.some((line) => line.includes('could not install alexfoxtm-twindesk')), logged.join('\n'));
    assertUpstream('takeDefault pin failure');
    assertDirectFileUntouched('takeDefault pin failure');
    assert.equal(hosts(read()).includes('Host twindesk-lab'), true);
  } finally {
    chmodBack(bKnown);
  }
});

test('disconnect and a disabled answer clear only that unit fork entries', () => {
  writeSeed();
  let aDefault = true;
  let bDefault = false;
  const aPeer = server();
  const a = new SshClient(aPeer, () => ({ terminal: { connectPc: true } }), {
    alias: 'twindesk-ryzen9',
    isDefault: () => aDefault,
    enabled: () => true,
  });
  const bPeer = server();
  const b = new SshClient(bPeer, () => ({ terminal: { connectPc: true } }), {
    alias: 'twindesk-mini',
    isDefault: () => bDefault,
    enabled: () => true,
  });
  connect(aPeer, '10.1.1.1');
  connect(bPeer, '10.2.2.2');
  const aKnown = knownPath('alexfoxtm-twindesk-ryzen9');
  const bKnown = knownPath('alexfoxtm-twindesk-mini');

  bPeer.emit(`t:${P.T.SSH_INFO}`, { enabled: false, why: 'not_allowed' }, { transport: 'wifi', address: '10.2.2.2' });
  assert.equal(b.status.ready, false);
  assert.equal(b.status.why, 'not_allowed');
  assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-mini'), false, 'a disabled unselected device left its fork block');
  assert.equal(fs.existsSync(bKnown), false, 'a disabled unselected device left its pin file');
  assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.1\.1\.1/);
  assert.match(blockBody(read(), 'alexfoxtm-twindesk-ryzen9'), /HostName 10\.1\.1\.1/);
  assert.equal(a.status.ready, true);
  assertUpstream('disabled unselected');
  assertDirectFileUntouched('disabled unselected');

  connect(bPeer, '10.2.2.2');
  assert.equal(b.status.ready, true);
  bPeer.emit('closed');
  assert.equal(b.status.ready, false);
  assert.equal(b.status.why, null);
  assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-mini'), false, 'disconnect left the unselected fork block');
  assert.equal(fs.existsSync(bKnown), false, 'disconnect left the unselected pin file');
  assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.1\.1\.1/);
  assert.equal(a.status.ready, true);
  assertUpstream('disconnect unselected');

  aPeer.emit('closed');
  assert.equal(a.status.ready, false);
  assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-ryzen9'), false);
  assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), false, 'disconnect of the selected device left the fork default');
  assert.equal(fs.existsSync(aKnown), false);
  assertUpstream('disconnect selected');
  assertDirectFileUntouched('disconnect selected');

  connect(aPeer, '10.1.1.1');
  connect(bPeer, '10.2.2.2');
  aDefault = false;
  bDefault = true;
  b.takeDefault();
  assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.2\.2\.2/);
  aPeer.emit('closed');
  assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-ryzen9'), false, 'disconnect left the previous device block');
  assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.2\.2\.2/, 'disconnect cleared a default that belongs to another device');
  assert.match(blockBody(read(), 'alexfoxtm-twindesk-mini'), /HostName 10\.2\.2\.2/);
  assert.equal(fs.existsSync(knownPath('alexfoxtm-twindesk-mini')), true);
  assertUpstream('disconnect previous default');

  aDefault = true;
  bDefault = false;
  connect(aPeer, '10.1.1.1');
  a.takeDefault();
  assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.1\.1\.1/);
  aPeer.emit(`t:${P.T.SSH_INFO}`, { enabled: false, why: 'remote_login_off' }, { transport: 'wifi', address: '10.1.1.1' });
  assert.equal(a.status.ready, false);
  assert.equal(a.status.why, 'remote_login_off');
  assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), false, 'a disabled selected device left the fork default');
  assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk-ryzen9'), false, 'a disabled selected device left its block');
  assert.equal(fs.existsSync(aKnown), false);
  assert.match(blockBody(read(), 'alexfoxtm-twindesk-mini'), /HostName 10\.2\.2\.2/);
  assertUpstream('disabled selected');

  const directPeer = server();
  const direct = new SshClient(directPeer, () => ({ terminal: { connectPc: true } }));
  connect(directPeer, '10.3.3.3');
  assert.equal(direct.status.ready, true);
  directPeer.emit('closed');
  assert.equal(direct.status.ready, false);
  assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), false, 'direct disconnect left the fork default');
  assert.equal(fs.existsSync(path.join(sshDir, 'alexfoxtm_twindesk_known_hosts')), false);
  assert.match(blockBody(read(), 'alexfoxtm-twindesk-mini'), /HostName 10\.2\.2\.2/, 'direct disconnect removed another device');
  assertUpstream('direct disconnect');
});

function stubInstance() {
  const inst = new Proxy({}, {
    get(target, prop) {
      if (typeof prop === 'symbol') return undefined;
      if (prop === 'byId') {
        if (!target.byId) target.byId = new Map();
        return target.byId;
      }
      if (prop === 'launched') {
        if (!target.launched) target.launched = new Set();
        return target.launched;
      }
      if (prop === 'focused') return false;
      if (!Object.prototype.hasOwnProperty.call(target, prop)) target[prop] = () => inst;
      return target[prop];
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });
  return inst;
}

function serviceModule() {
  const ctor = function StubExport() { return stubInstance(); };
  return new Proxy(ctor, {
    get(_target, prop) {
      if (typeof prop === 'symbol') return undefined;
      if (prop === 'meshFileClip') return () => ctor;
      if (prop === 'filesRelay') return () => stubInstance();
      if (prop === 'linkStats') return () => () => {};
      if (prop === 'channel') return (x) => x;
      return ctor;
    },
  });
}

test('selecting a device with no terminal unit clears only the fork default', () => {
  writeSeed();
  const host = { address: '10.9.9.9', port: 22, user: 'alex', identityFile: '/k', knownHostsFile: '/kh' };
  SshConfig.setHost(host, 'fork');
  const phone = {
    id: 'phone-1', peerOs: 'android', connected: true,
    displayName() { return 'Pixel'; }, ctx: null,
  };
  const selected = [];
  const meshHub = {
    selectedId: phone.id,
    server: { setMaxListeners() {} },
    device: { id: 'mac-self' },
    pairing: { paired: [] },
    links: { get() { return null; } },
    sessions: {
      get(id) { return id === phone.id ? phone : null; },
      list() { return [phone]; },
    },
    bus: { on() {}, onPeer() {}, send() {}, connectedIds() { return []; } },
    route() { return { targetId: null, refresh() {}, on() {}, once() {}, off() {}, listenerCount() { return 0; }, emit() {} }; },
    audioRoute() { return {}; },
    on(event, fn) { if (event === 'selected') selected.push(fn); },
  };
  const realLoad = Module._load;
  const servicesFile = `${path.sep}mac${path.sep}mesh${path.sep}services.js`;
  const pass = new Set([
    path.join(root, 'shared/protocol.js'),
    path.join(root, 'shared/sshconfig.js'),
    path.join(root, 'shared/papps-mesh.js'),
    path.join(root, 'mac/ssh-client.js'),
  ].map((file) => fs.realpathSync(file)));
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return {
        powerSaveBlocker: { start() { return 1; }, stop() {} },
        app: { getPath() { return sshDir; } },
      };
    }
    const fromServices = parent && parent.filename && parent.filename.endsWith(servicesFile);
    if (!fromServices || !request.startsWith('.')) return realLoad.apply(this, arguments);
    const resolved = path.resolve(path.dirname(parent.filename), request);
    const file = fs.existsSync(resolved) ? resolved : `${resolved}.js`;
    let realFile = file;
    try { realFile = fs.realpathSync(fs.existsSync(file) ? file : resolved); } catch { return serviceModule(); }
    if (pass.has(realFile)) return realLoad.apply(this, arguments);
    return serviceModule();
  };
  try {
    delete process.env.TWINDESK_NETEM_PHONE;
    delete process.env.TWINDESK_LINK_STATS;
    const { startServices } = require('../mesh/services.js');
    const started = startServices({
      server: { setMaxListeners() {}, current: null },
      getSettings: () => ({
        app: { keepAwake: false, keepAwakeAlways: false },
        terminal: { connectPc: true },
        keys: { swapCtrlCmd: false },
        streamInput: false,
      }),
      pushState() {},
      onHelperReady() {},
      hub: meshHub,
      mesh: { peers() { return []; }, get() { return null; } },
      layoutSync: null,
      selfName: () => 'Studio',
      consent: null,
    });
    assert.equal(started.sshClient.byId.size, 0, 'a phone must not get a terminal unit');
    assert.equal(selected.length, 1);
    assert.ok(read().includes('Host alexfoxtm-twindesk\n'), 'startup cleared the fork default');
    selected[0](phone.id);
    assert.equal(read(), SEEDED, 'selecting a phone rewrote upstream ssh config or left the fork default');
    assert.equal(fs.existsSync(path.join(sshDir, 'config.before-twindesk')), false);
    assertUpstream('phone selection');
    SshConfig.setHost(host, 'fork');
    selected[0](null);
    assert.equal(read(), SEEDED, 'clearing the selection rewrote upstream ssh config or left the fork default');
    assert.equal(started.sshClient.byId.size, 0);
  } finally {
    Module._load = realLoad;
  }
});

test('every viewer sees how each platform reaches this computer', () => {
  const { termMeshView } = require('../../shared/term-mesh.js');
  const nickOf = (id) => (id === 'self1' ? 'studio' : '');
  const namesFor = (scope) => ({
    nick: nickOf,
    alias: (id, name) => SshConfig.aliasFor(nickOf(id) || name, id, scope),
  });
  const input = {
    selfId: 'self1',
    selfName: 'Studio',
    devices: () => [{ id: 'peer', name: 'Ryzen', os: 'win', connected: true }],
    consent: { get: (_id, feature, dir) => feature === 'terminal' && dir === 'in' },
    unit: () => ({ ready: true, why: '' }),
  };
  const forkView = termMeshView({ ...input, names: namesFor('fork') });
  const winView = termMeshView({ ...input, names: namesFor('upstream') });
  assert.equal(forkView.me.alias, 'alexfoxtm-twindesk-studio');
  assert.equal(winView.me.alias, 'twindesk-studio');
  assert.equal(forkView.me.reach.mac, 'alexfoxtm-twindesk-studio');
  assert.equal(forkView.me.reach.other, 'twindesk-studio');
  assert.deepEqual(winView.me.reach, forkView.me.reach);
  assert.equal(forkView.devices[0].alias, 'alexfoxtm-twindesk-ryzen');
  assert.equal(winView.devices[0].alias, 'twindesk-ryzen');

  const source = fs.readFileSync(path.join(root, 'shared/ui-term-mesh.js'), 'utf8');
  const render = (view) => {
    const rows = [];
    const els = [];
    const UI = {
      api: { termMesh() {}, setConsent() {} },
      el(tag, opts, kids) {
        const node = {
          tag, opts: opts || {}, kids, hidden: false,
          classList: { add() {} }, append() {}, setAttribute() {},
          querySelector() { return node; }, replaceChildren() {},
        };
        els.push(node);
        return node;
      },
      card() {
        const node = { hidden: false, querySelector() { return node; }, replaceChildren() {} };
        return node;
      },
      button() { return { setAttribute() {} }; },
      row(title, hint) {
        rows.push({ title, hint });
        return { classList: { add() {} }, onclick: null };
      },
    };
    const I18n = {
      t(key, vars) {
        return String(key).replace(/\{(\w+)\}/g, (match, name) => (
          vars && Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
        ));
      },
    };
    const window = {};
    const context = {
      UI, I18n, window, console,
      localStorage: {
        getItem(key) { return key === 'td.termmesh.open' ? '["into"]' : null; },
        setItem() {},
      },
      setTimeout() {},
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    window.TermMesh.create().render(view);
    return { rows, els };
  };
  for (const view of [forkView, winView]) {
    const { rows, els } = render(view);
    const hint = rows.map((row) => row.hint).find((text) => String(text).includes('The others reach this computer'));
    assert.match(hint, /ssh alexfoxtm-twindesk-studio/);
    assert.match(hint, /ssh twindesk-studio/);
    const into = els.filter((node) => node.opts.class === 'sf-dev-os').map((node) => node.opts.text);
    assert.deepEqual(into, ['ssh ' + view.devices[0].alias]);
  }
});

test('a late close of the replaced direct connection keeps the new fork SSH entry', () => {
  writeSeed();
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fork-ssh-cert-'));
  const keyPath = path.join(certDir, 'k.pem');
  const certPath = path.join(certDir, 'c.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', keyPath, '-out', certPath, '-days', '1', '-subj', '/CN=Test',
  ], { stdio: 'ignore' });
  const { Server } = require('../server.js');
  const { Peer } = require('../peer.js');
  const saved = { TWINDESK_NO_FX2: process.env.TWINDESK_NO_FX2, TWINDESK_NO_IL: process.env.TWINDESK_NO_IL };
  process.env.TWINDESK_NO_FX2 = '1';
  process.env.TWINDESK_NO_IL = '1';
  const raw = new Server({ keyPem: fs.readFileSync(keyPath, 'utf8'), certPem: fs.readFileSync(certPath, 'utf8') }, { hold: true });
  const link = new EventEmitter();
  link.poke = () => {};
  let peer;
  try {
    peer = new Peer(raw, link);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  const ssh = new SshClient(peer, () => ({ terminal: { connectPc: true } }));
  const socket = (address) => {
    const ctx = { authed: false, address, transport: 'wifi', os: P.OS.WIN, released: false, connectedAt: Date.now(), lastRx: Date.now() };
    const ws = {
      readyState: 1, OPEN: 1, address, transport: 'ip', lastRx: ctx.lastRx, ctx,
      send() {},
      close() { ws.closeAsked = true; },
      terminate() {},
    };
    ctx.ws = ws;
    return ctx;
  };
  const info = { t: P.T.SSH_INFO, enabled: true, user: 'alex', port: 22, hostKeys: [KEYLINE] };
  try {
    const older = socket('10.5.5.1');
    raw.sockets.add(older);
    raw.authenticate(older, { deviceId: 'dev-a', name: 'Alpha', os: P.OS.WIN }, { t: P.T.WELCOME });
    raw.emit('message', info, older);
    assert.equal(ssh.status.ready, true);
    assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.5\.5\.1/);

    const newer = socket('10.5.5.2');
    raw.sockets.add(newer);
    raw.authenticate(newer, { deviceId: 'dev-b', name: 'Beta', os: P.OS.WIN }, { t: P.T.WELCOME });
    assert.equal(older.ws.closeAsked, true, 'the replacement did not close the previous socket');
    assert.equal(raw.current, newer);
    raw.emit('message', info, newer);
    assert.equal(ssh.status.ready, true);
    assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.5\.5\.2/);
    const pin = path.join(sshDir, 'alexfoxtm_twindesk_known_hosts');
    const pinned = fs.readFileSync(pin, 'utf8');

    // The previous socket's close is what server.js emits after authenticate has already installed B.
    raw._onSocketClose(older.ws, 1000, Buffer.from('replaced'));
    assert.equal(raw.current, newer);
    assert.equal(ssh.status.ready, true, 'the replaced connection was marked unready');
    assert.equal(ssh.status.why, null);
    assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.5\.5\.2/);
    assert.equal(fs.readFileSync(pin, 'utf8'), pinned);
    assertUpstream('replaced direct connection');
  } finally {
    raw.close();
    fs.rmSync(certDir, { recursive: true, force: true });
  }
});

test('disconnecting an unselected device with the same name leaves the selected pin', () => {
  writeSeed();
  assert.equal(SshConfig.aliasFor('Studio', 'device-a', 'fork'), 'alexfoxtm-twindesk-studio');
  assert.equal(SshConfig.aliasFor('Studio', 'device-b', 'fork'), 'alexfoxtm-twindesk-studio');
  assert.equal(SshConfig.aliasFor('Studio', 'device-a'), 'twindesk-studio');
  assert.equal(SshConfig.aliasFor('Studio', 'device-b'), 'twindesk-studio');
  let selected = 'b';
  const aPeer = server();
  const a = new SshClient(aPeer, () => ({ terminal: { connectPc: true } }), {
    alias: 'twindesk-studio',
    isDefault: () => selected === 'a',
    enabled: () => true,
  });
  const bPeer = server();
  const b = new SshClient(bPeer, () => ({ terminal: { connectPc: true } }), {
    alias: 'twindesk-studio',
    isDefault: () => selected === 'b',
    enabled: () => true,
  });
  connect(aPeer, '10.4.4.1');
  connect(bPeer, '10.4.4.2');
  const alias = 'alexfoxtm-twindesk-studio';
  const pin = knownPath(alias);
  assert.equal(a.status.ready, true);
  assert.equal(b.status.ready, true);
  assert.match(blockBody(read(), alias), /HostName 10\.4\.4\.2/);
  assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.4\.4\.2/);
  assert.ok(blockBody(read(), 'alexfoxtm-twindesk').includes(path.basename(pin)));
  const pinned = fs.readFileSync(pin, 'utf8');

  aPeer.emit('closed');
  assert.equal(a.status.ready, false);
  assert.equal(a.status.why, null);
  assert.equal(b.status.ready, true, 'the selected device was marked unready');
  assert.match(blockBody(read(), alias), /HostName 10\.4\.4\.2/);
  assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.4\.4\.2/);
  assert.equal(fs.readFileSync(pin, 'utf8'), pinned, 'the unselected device removed the selected pin');
  assertUpstream('same-name disconnect');
  assertDirectFileUntouched('same-name disconnect');

  bPeer.emit('closed');
  assert.equal(b.status.ready, false);
  assert.equal(hosts(read()).includes(`Host ${alias}`), false, 'the device that installed the alias left its block');
  assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), false, 'the selected device left the fork default');
  assert.equal(fs.existsSync(pin), false);
  assertUpstream('same-name owner disconnect');
});

test('reselecting a connected device retries a failed fork install', () => {
  writeSeed();
  let selected = 'a';
  const aPeer = server();
  const a = new SshClient(aPeer, () => ({ terminal: { connectPc: true } }), {
    alias: 'twindesk-ryzen9',
    isDefault: () => selected === 'a',
    enabled: () => true,
  });
  const bPeer = server();
  const b = new SshClient(bPeer, () => ({ terminal: { connectPc: true } }), {
    alias: 'twindesk-mini',
    isDefault: () => selected === 'b',
    enabled: () => true,
  });
  connect(aPeer, '10.1.1.1');
  connect(bPeer, '10.2.2.2');
  assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.1\.1\.1/);
  const bKnown = knownPath('alexfoxtm-twindesk-mini');
  fs.chmodSync(bKnown, 0o400);
  try {
    selected = 'b';
    const failed = captureError(() => b.takeDefault());
    assert.equal(hosts(read()).includes('Host alexfoxtm-twindesk'), false, 'a failed install left the previous computer selected');
    assert.equal(b.status.ready, false);
    assert.match(b.status.why, /EACCES/);
    assert.equal(a.status.ready, true);
    assert.match(blockBody(read(), 'alexfoxtm-twindesk-ryzen9'), /HostName 10\.1\.1\.1/);
    assert.match(blockBody(read(), 'alexfoxtm-twindesk-mini'), /HostName 10\.2\.2\.2/);
    assert.ok(failed.some((line) => line.includes('could not install alexfoxtm-twindesk')), failed.join('\n'));

    fs.chmodSync(bKnown, 0o600);
    selected = 'a';
    a.takeDefault();
    assert.equal(a.status.ready, true);
    assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.1\.1\.1/);
    selected = 'b';
    b.takeDefault();
    assert.equal(b.status.ready, true, 'reselecting B left it unready');
    assert.equal(b.status.why, null);
    assert.match(blockBody(read(), 'alexfoxtm-twindesk'), /HostName 10\.2\.2\.2/);
    assert.match(blockBody(read(), 'alexfoxtm-twindesk-mini'), /HostName 10\.2\.2\.2/);
    assert.ok(fs.readFileSync(bKnown, 'utf8').includes(KEYLINE));
    assert.equal(a.status.ready, true);
    assertUpstream('reselect after a failed install');
    assertDirectFileUntouched('reselect after a failed install');
  } finally {
    chmodBack(bKnown);
  }
});
