// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device SSH on the Mac fork writes and removes only alexfoxtm-twindesk names.
// A temp HOME holds a pre-existing Host twindesk block and macshare_* files; the real ~/.ssh is not used.
// The unscoped setHost path (Windows and Linux) still owns Host twindesk.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');

const root = path.join(__dirname, '..', '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fork-ssh-'));
const prevHome = process.env.HOME;
const prevProfile = process.env.USERPROFILE;
process.env.HOME = home;
process.env.USERPROFILE = home;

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

function read() {
  return fs.readFileSync(configPath, 'utf8');
}

function upstreamSlice(text) {
  const start = text.indexOf('# >>> twindesk (managed by TwinDesk, do not edit)');
  const endMark = '# <<< twindesk';
  const end = start < 0 ? -1 : text.indexOf(endMark, start);
  assert.ok(start >= 0 && end > start, 'upstream Host twindesk block missing');
  return text.slice(start, end + endMark.length);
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
  const text = read();
  assert.equal(upstreamSlice(text), UPSTREAM, `${label}: upstream block`);
  assert.equal(text.includes('Host work\n  HostName w.example\n'), true, `${label}: user lines`);
  assert.equal(text.split('\n').some((line) => line.startsWith('Host twindesk-')), false, `${label}: upstream per-device host`);
  assert.equal(fs.existsSync(path.join(sshDir, 'config.before-twindesk')), false, `${label}: upstream backup`);
  for (const [name, body] of Object.entries(MACSHARE)) {
    assert.equal(fs.readFileSync(path.join(sshDir, name), 'utf8'), body, `${label}: ${name}`);
  }
  const extras = fs.readdirSync(sshDir).filter((name) => name.startsWith('macshare') && !Object.hasOwn(MACSHARE, name));
  assert.deepEqual(extras, [], `${label}: new macshare file`);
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
  try {
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(configPath, `Host work\n  HostName w.example\n\n${UPSTREAM}\n`);
    for (const [name, body] of Object.entries(MACSHARE)) fs.writeFileSync(path.join(sshDir, name), body, { mode: 0o600 });
    fs.writeFileSync(path.join(sshDir, 'alexfoxtm_twindesk_known_hosts'), DIRECT_KNOWN, { mode: 0o600 });
    const seeded = read();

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
    assert.deepEqual(hosts(read()), ['Host work', 'Host twindesk', 'Host alexfoxtm-twindesk-ryzen9', 'Host alexfoxtm-twindesk']);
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
    assert.deepEqual(hosts(read()), ['Host work', 'Host twindesk']);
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
    assert.deepEqual(hosts(read()), ['Host work', 'Host twindesk']);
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
    assert.deepEqual(hosts(read()), ['Host work', 'Host twindesk']);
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
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevProfile;
  }
});
