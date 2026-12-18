// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// MCP framing on stdio: a line that is valid JSON but not a request object (null) gets an error
// reply, and the server stays up for the next line (a ping). It needs no TwinDesk and reads no
// Local API key: TWINDESK_API_FILE points at a file that isn't there, and ping never asks for one.
// Run: node tools/twindesk-mcp/protocol.test.js
'use strict';

const assert = require('assert');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');

const server = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, TWINDESK_API_FILE: path.join(__dirname, 'no-such-local-api.json') },
});
const lines = readline.createInterface({ input: server.stdout })[Symbol.asyncIterator]();
const next = async () => {
  const r = await lines.next();
  return { done: r.done, value: r.done ? undefined : JSON.parse(r.value) };
};
const timer = setTimeout(() => { server.kill(); console.error('twindesk-mcp protocol: no answer in 10 s'); process.exit(1); }, 10000);

(async () => {
  server.stdin.write('null\n');
  server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) + '\n');

  const bad = await next();
  assert.ok(!bad.done, 'the server exited on the null line');
  assert.strictEqual(bad.value.id, null);
  assert.strictEqual(bad.value.result, undefined);
  assert.ok(bad.value.error, 'the null line got an error reply');

  const ping = await next();
  assert.ok(!ping.done, 'the server exited before the ping');
  assert.strictEqual(ping.value.id, 1);
  assert.deepStrictEqual(ping.value.result, {});

  assert.strictEqual(server.exitCode, null, 'the process is still up after the ping');
  console.log('twindesk-mcp protocol: all passed');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => {
  clearTimeout(timer);
  server.stdin.end();
  server.kill();
});
