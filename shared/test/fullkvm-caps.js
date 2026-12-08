// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Full KVM: Caps Lock and Num Lock (shared/capsync.js) go to the service while it has the mouse and
// keyboard (Windows: its agent, on the input desktop, the lock and login screens too; the machine node
// has no helper of its own), and to our own helper when it hasn't.
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const linkModule = require.resolve('../fullkvm/svc-link.js');
const pipe = '\\\\.\\pipe\\TwinDesk.kvm';
delete process.env.TWINDESK_KVM_KEY;
const { SvcLink: DefaultSvcLink } = require(linkModule);
assert.strictEqual(new DefaultSvcLink(pipe).keyFile,
  path.join(process.env.ProgramData || 'C:\\ProgramData', 'TwinDesk', 'kvm.key'));
delete require.cache[linkModule];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fkcaps-'));
const SOCK = process.platform === 'win32' ? '\\\\.\\pipe\\' + path.basename(dir) : path.join(dir, 'kvm.sock'); // a named pipe on Windows
process.env.TWINDESK_KVM_SOCK = SOCK;
// Windows: the service proves itself with an HMAC of our nonce under its key (Service.cs, svc-link.js)
const KEY = crypto.randomBytes(32);
const keyFile = path.join(dir, 'test-kvm.key');
process.env.TWINDESK_KVM_KEY = keyFile;
if (process.platform === 'win32') fs.writeFileSync(keyFile, KEY.toString('hex'));
const { SvcLink } = require(linkModule);
const { CapsSync } = require('../capsync.js');

const own = [];
class Base extends EventEmitter {
  request(cmd, args) { own.push({ cmd, ...args }); return Promise.resolve({ ok: true, on: true, num: false }); }
  send() {}
}
const Helper = require('../fullkvm/route.js')(Base);

// The service, as Service.cs answers caps through its agent: {on, num} as the input desktop has them.
const heard = [];
const state = { on: false, num: false };
const server = net.createServer((sock) => {
  sock.on('error', () => {});
  sock.write(JSON.stringify({ event: 'ready', backend: 'agent' }) + '\n');
  let buf = '';
  sock.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (m.cmd === 'hello') {
        const proof = crypto.createHmac('sha256', KEY).update(m.nonce).digest('hex');
        sock.write(JSON.stringify({ event: 'hello', proof }) + '\n');
        continue;
      }
      heard.push(m);
      if (m.cmd !== 'caps') continue;
      if (typeof m.set === 'boolean') state.on = m.set;
      if (typeof m.num === 'boolean') state.num = m.num;
      sock.write(JSON.stringify({ id: m.id, ok: true, on: state.on, num: state.num }) + '\n');
    }
  });
});

const waitFor = async (f) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(f()); };

(async () => {
  assert.strictEqual(new SvcLink(pipe).keyFile, keyFile);

  // Before the service: our own helper answers.
  const before = new Helper();
  const caps0 = new CapsSync({ helper: before, platform: 'win' });
  assert.deepStrictEqual(await caps0.get(), { on: true, num: false });
  assert.strictEqual(own.length, 1);
  before.svc.stop();

  await new Promise((r) => server.listen(SOCK, r));
  const h = new Helper();
  await waitFor(() => h.viaService);
  const caps = new CapsSync({ helper: h, platform: 'win' });
  own.length = 0;

  // The other computer's locks, set by the service's agent, not by ours.
  await caps.set(true, true);
  assert.deepStrictEqual(heard.filter((m) => m.cmd === 'caps').map(({ set, num }) => ({ set, num })), [{ set: true, num: true }]);
  assert.deepStrictEqual(state, { on: true, num: true });
  // Ours handed over as the service sees them.
  assert.deepStrictEqual(await caps.get(), { on: true, num: true });
  assert.strictEqual(own.length, 0, 'nothing to our own helper while the service has the input');

  h.svc.stop();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('fullkvm-caps: ok');
})().catch((e) => {
  console.error(e);
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(1);
});
