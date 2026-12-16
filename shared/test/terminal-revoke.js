// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal (mac/terminal.js): turning "Allow shells here" off, or forgetting a device,
// takes that device's key out of ~/.ssh/authorized_keys whichever line ending the file has.
// A file edited or synced on Windows has \r before each \n (and an editor may leave trailing
// spaces); sshd still honours the key there, so a marker match that needs the exact end of
// line leaves a revoked device with a shell.
// Run: node shared/test/terminal-revoke.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-terminal-revoke-'));
os.homedir = () => home;
const keys = path.join(home, '.ssh', 'authorized_keys');
fs.mkdirSync(path.dirname(keys), { recursive: true });

const KEY = 'ssh-ed25519 Zml4dHVyZQ==';
const OPT = 'no-agent-forwarding,no-X11-forwarding,no-port-forwarding';
const line = (id, end = '\n') => `${OPT} ${KEY} alexfoxtm-twindesk:${id}${end}`;
const unmanaged = 'ssh-ed25519 ZGlmZmVyZW50 unmanaged';

let allow = true;
const { Terminal } = require('../../mac/terminal.js');
const terminal = Object.assign(Object.create(Terminal.prototype), {
  keys: new Map(),
  consent: null,
  getSettings: () => ({ terminal: { allowPc: allow } }),
  server: { current: null, send: () => {} },
});

try {
  fs.writeFileSync(keys, [
    unmanaged + '\n',
    line('crlf', '\r\n'),
    line('spaces', '   \n'),
    line('keep'),
    `ssh-ed25519 ZGlmZmVyZW50 macshare:upstream\r\n`,
  ].join(''));

  // While the switch is on, every key stays.
  terminal.applySettings();
  let text = fs.readFileSync(keys, 'utf8');
  for (const id of ['crlf', 'spaces', 'keep', 'upstream']) assert.ok(text.includes(`:${id}`), `allowed ${id} stays`);

  // Switch off: every marked line goes, a CRLF one included; other people's lines stay.
  allow = false;
  terminal.applySettings();
  text = fs.readFileSync(keys, 'utf8');
  for (const id of ['crlf', 'spaces', 'keep', 'upstream']) assert.ok(!text.includes(`:${id}`), `revoked ${id} is gone`);
  assert.ok(text.includes(unmanaged), 'an unmanaged line is kept');

  // A marker that only starts with another id's is another device's line: left alone.
  fs.appendFileSync(keys, line('peer1x'));
  terminal.forget('peer1');
  assert.ok(fs.readFileSync(keys, 'utf8').includes('alexfoxtm-twindesk:peer1x'), 'a longer id is not this device');
  terminal.forget('peer1x');

  // Forget removes that device's line too, with a CRLF ending.
  fs.appendFileSync(keys, line('forgotten', '\r\n'));
  terminal.forget('forgotten');
  assert.ok(!fs.readFileSync(keys, 'utf8').includes(':forgotten'), 'a forgotten device is gone');
  console.log('terminal-revoke: ok');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
