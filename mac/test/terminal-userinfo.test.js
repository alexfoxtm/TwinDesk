// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal (mac/terminal.js): os.userInfo() can throw when the process has no passwd
// entry (a sandbox, a removed account, a service user). The view getter and the ssh.info
// answer must survive that: the user name becomes empty and both still return/send.
// Offline: a temp HOME, a stubbed userInfo and socket, no Electron.
// Run: node mac/test/terminal-userinfo.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-terminal-userinfo-'));
os.homedir = () => home;

// The constructor starts a 15 s refresh timer; it is not what this test checks and would
// keep the process alive forever.
const realSetInterval = global.setInterval;
global.setInterval = () => ({ unref() {} });

const P = require('../../shared/protocol.js');
const { Terminal } = require('../terminal.js');

const KEY = 'ssh-ed25519 Zml4dHVyZQ==';

async function run() {
  // sshd looks up as reachable, with no real socket.
  net.connect = () => {
    const socket = new EventEmitter();
    socket.destroy = () => {};
    process.nextTick(() => socket.emit('connect'));
    return socket;
  };

  const sent = [];
  const terminal = new Terminal(
    { on() {}, send(_ctx, msg) { sent.push(msg); }, current: null },
    () => ({ terminal: { allowPc: true } }),
  );

  os.userInfo = () => { throw new Error('no passwd entry'); };

  const before = terminal.view;
  assert.equal(before.user, '', 'the view uses an empty user when userInfo throws');
  assert.equal(before.installed, 0, 'and still reports the installed count');

  terminal.keys.set('dev', KEY);
  await terminal._answer({ deviceId: 'dev' });

  assert.equal(sent.length, 1, 'the ssh.info answer is still sent when userInfo throws');
  assert.equal(sent[0].t, P.T.SSH_INFO);
  assert.equal(sent[0].user, '', 'with an empty user');
  assert.equal(sent[0].port, 22);

  const after = terminal.view;
  assert.equal(after.user, '', 'the view survives after the key is installed');
  assert.equal(after.installed, 1, 'and sees the installed key');

  const file = path.join(home, '.ssh', 'authorized_keys');
  const read = fs.readFileSync;
  let reads = 0, lookups = 0;
  os.userInfo = () => { lookups++; return { username: 'fixture' }; };
  fs.readFileSync = (p, ...args) => {
    if (p === file) reads++;
    return read(p, ...args);
  };
  try {
    assert.equal(terminal.view.user, 'fixture', 'a failed lookup can recover');
    assert.equal(terminal.view.installed, 1);
    assert.equal(lookups, 1);
    assert.equal(reads, 0, 'unchanged views reuse the count');
    const line = read(file, 'utf8');
    fs.writeFileSync(file, line.replace('alexfoxtm', 'unmanaged'));
    fs.utimesSync(file, 100, 100);
    assert.equal(terminal.view.installed, 0, 'same-size external edit');
    fs.appendFileSync(file, line);
    assert.equal(terminal.view.installed, 1, 'new external entry');
    fs.unlinkSync(file);
    assert.equal(terminal.view.installed, 0, 'external deletion');
    fs.writeFileSync(file, line);
    assert.equal(terminal.view.installed, 1, 'recreation');
    terminal.forget('dev');
    assert.equal(terminal.view.installed, 0, 'local revocation');
  } finally {
    fs.readFileSync = read;
  }

  console.log('terminal userinfo: ok');
}

run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => {
  global.setInterval = realSetInterval;
  fs.rmSync(home, { recursive: true, force: true });
});
