// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The session port taken (docs/guide/troubleshooting.md: "TwinDesk retries every 10 seconds"):
// the Direct and Multi-device servers keep trying while another process holds the port, and stop
// once they listen or close. Loopback and a throwaway port only: nothing of this Mac's real port is
// used unless MACSHARE_DEV_PORT says which (a red run against the old code never touches 47800).
// Run with: node mac/test/listen-retry.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// A throwaway certificate, made once in a temporary folder that goes at exit.
let cert = null;
function loadCert() {
  if (cert) return cert;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-listen-retry-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const key = path.join(dir, 'k.pem');
  const crt = path.join(dir, 'c.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '1', '-subj', '/CN=Test'], { stdio: 'ignore' });
  cert = { keyPem: fs.readFileSync(key, 'utf8'), certPem: fs.readFileSync(crt, 'utf8') };
  return cert;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(what, check, ms = 3000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (check()) return;
    await sleep(10);
  }
  throw new Error(`timed out waiting for ${what}`);
}

// Hold a port, as another process would.
async function blocker() {
  const sock = net.createServer();
  await new Promise((resolve, reject) => { sock.once('error', reject); sock.listen(0, '0.0.0.0', resolve); });
  return {
    port: sock.address().port,
    close: () => new Promise((resolve) => sock.close(resolve)),
  };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('Direct: a taken port is retried, and listening clears it', async () => {
  const { Server } = require('../server.js');
  const held = await blocker();
  const server = new Server(loadCert(), { hold: true, port: held.port, listenRetryMs: 30 });
  try {
    assert.strictEqual(server.port, held.port, 'the server takes the port it was given');
    let errors = 0;
    server.on('listenError', () => errors++);
    const listening = new Promise((r) => server.once('listening', r));
    server.listen();
    await waitFor('the first refusal', () => errors > 0);
    assert.strictEqual(server.https.listening, false, 'nothing listens while the port is held');
    await held.close();
    await Promise.race([listening, sleep(3000).then(() => { throw new Error('no retry after the port was freed'); })]);
    assert.strictEqual(server.https.listening, true, 'the retry took the freed port');
  } finally {
    server.close();
    await held.close().catch(() => {});
  }
});

test('Direct: closing stops the retries', async () => {
  const { Server } = require('../server.js');
  const held = await blocker();
  const server = new Server(loadCert(), { hold: true, port: held.port, listenRetryMs: 30 });
  try {
    assert.strictEqual(server.port, held.port, 'the server takes the port it was given');
    let errors = 0;
    server.on('listenError', () => errors++);
    server.listen();
    await waitFor('the first refusal', () => errors > 0);
    server.close();
    const seen = errors;
    await sleep(200); // several retry periods
    assert.strictEqual(errors, seen, 'a closed server asks again for nothing');
  } finally {
    await held.close();
  }
});

test('Multi-device: a taken port is retried, and listening clears it', async () => {
  const { Server } = require('../mesh/server.js');
  const held = await blocker();
  const server = new Server({ ...loadCert(), port: held.port, listenRetryMs: 30, tick: false });
  try {
    let errors = 0;
    server.on('listenError', () => errors++);
    const listening = new Promise((r) => server.once('listening', r));
    await waitFor('the first refusal', () => errors > 0);
    assert.strictEqual(server.https.listening, false, 'nothing listens while the port is held');
    await held.close();
    await Promise.race([listening, sleep(3000).then(() => { throw new Error('no retry after the port was freed'); })]);
    assert.strictEqual(server.https.listening, true, 'the retry took the freed port');
  } finally {
    server.close();
    await held.close().catch(() => {});
  }
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`passed: ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAILED: ${name}\n${e.stack || e}`);
    }
  }
  process.exit(failed ? 1 : 0);
})();
