// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal (mac/terminal.js): turning "Allow shells here" off, or forgetting a device,
// takes that device's key out of ~/.ssh/authorized_keys whichever line ending the file has.
// A file edited or synced on Windows has \r before each \n (and an editor may leave trailing
// spaces); sshd still honours the key there, so a marker match that needs the exact end of
// line leaves a revoked device with a shell.
// A forgotten device's socket is open for up to a second more: a key it sends then is not written,
// and no message of it reaches the server's listeners (the real Direct Server, Pairing, Peer and
// Terminal; the client does not answer the close). Nor does one of a device that was taken over.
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

async function lateKey() {
  process.env.TWINDESK_NO_FX2 = '1';
  const P = require('../protocol.js');
  const store = require('../../mac/store.js');
  const { Server } = require('../../mac/server.js');
  const { Pairing } = require('../../mac/pairing.js');
  const { Peer } = require('../../mac/peer.js');
  const { loadTestCert, hello, rawConnect, waitFor } = require('../../mac/mesh/test/lib/mesh.js');
  const id = 'c'.repeat(32);
  const token = 'ab'.repeat(32);
  store.init(path.join(home, 'profile'));
  store.write('paired.json', [{ id, name: 'PC', os: P.OS.WIN, tokenHash: P.sha256Hex(token) }]);
  const tls = loadTestCert();
  const server = new Server(tls, { hold: true });
  server.https.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.https.once('listening', resolve));
  const pairing = new Pairing(server, { macId: 'd'.repeat(32), macName: 'Mac', fp: tls.fp });
  const link = Object.assign(new EventEmitter(), { poke() {}, ctx: null });
  const term = new Terminal(new Peer(server, link), () => ({ terminal: { allowPc: true } }));
  const has = () => fs.readFileSync(keys, 'utf8').includes(`:${id}`);
  const { client } = await hello(server.https.address().port, { id, name: 'PC', token });
  try {
    client.send({ t: P.T.SSH_KEY, pub: KEY });
    await waitFor(has, 'the key of a paired device');
    const ctx = server.current;
    client.ws.pause(); // it never reads the close frame, so it never answers it
    term.forget(id);
    pairing.forget(id);
    assert.ok(!has(), 'Forget removes the key');
    let late = 0;
    let delivered = 0;
    ctx.ws.on('message', () => late++);
    server.on('message', (m, from) => { if (from === ctx) delivered++; });
    client.send({ t: P.T.SSH_KEY, pub: KEY });
    client.send({ t: 'test.note' });
    await waitFor(() => late === 2, 'the late messages to arrive');
    await waitFor(() => ctx.ws.readyState === 3, 'the forgotten socket to end', 2000);
    assert.equal(delivered, 0, 'nothing sent after Forget is delivered');
    assert.ok(!has(), 'a key sent after Forget is not written');
    assert.equal(term.keys.has(id), false, 'nor kept for later');

    // Taken over: its session waits for the close to be answered, so the guard in _onMessage alone mutes it.
    pairing.paired = [id, 'e'.repeat(32)].map((x) => ({ id: x, name: 'PC', os: P.OS.WIN, tokenHash: P.sha256Hex(token) }));
    const old = await hello(server.https.address().port, { id, name: 'PC', token });
    const was = server.current;
    let sent = 0;
    let heard = 0;
    was.ws.on('message', () => sent++);
    server.on('message', (m, from) => { if (from === was) heard++; });
    old.client.ws.pause();
    const next = await rawConnect(server.https.address().port);
    next.send({ t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: 'e'.repeat(32), name: 'PC', os: P.OS.WIN, token, takeover: true });
    assert.equal((await next.until((m) => m.t === P.T.WELCOME || m.t === P.T.ERROR)).t, P.T.WELCOME);
    old.client.send({ t: 'test.note' });
    await waitFor(() => sent === 1, 'the late message to arrive');
    assert.equal(heard, 0, 'nothing sent after a Take over is delivered');
    old.client.close();
    next.close();
  } finally {
    client.close();
    server.close();
  }

  // Terminal refuses it by itself too, whatever delivered the message.
  const ws = {};
  terminal.server = { current: { ws, released: true } };
  assert.equal(terminal._live(terminal.server.current, ws), false, 'a released session is not live');
  terminal.server.current.released = false;
  assert.equal(terminal._live(terminal.server.current, ws), true);
}

(async () => {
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
  const { startClock } = require('../../mac/mesh/test/lib/run.js');
  const stopClock = startClock();
  try { await lateKey(); } finally { stopClock(); }
  console.log('terminal-revoke: ok');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => {
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(); // Terminal's 15 s refresh timer has no stop
});
