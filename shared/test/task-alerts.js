// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { LocalApi } = require('../localapi');
const { OS, T } = require('../protocol');
const { TaskAlerts } = require('../task-alerts');

const NOTIFY_SCRIPT = path.join(__dirname, '../twindesk-notify.js');

function fixture() {
  const peer = new EventEmitter();
  const ctx = { os: OS.ANDROID, deviceId: 'phone', authed: true, ws: { readyState: 1 } };
  peer.current = ctx;
  peer.outbound = c => c === peer.current && c.ws.readyState === 1 ? c.ws : null;
  const sent = [];
  peer.send = (ctx, message) => sent.push([ctx.ws, message]);
  const alerts = new TaskAlerts(peer, { typed: true, socketOf: (c) => peer.outbound(c) });
  const policy = (on, ws = ctx.ws) => peer.emit(`t:${T.TASK_ALERT_POLICY}`, { on }, ctx, ws);
  return { peer, ctx, alerts, policy, sent };
}

test('approved Android session receives one alert with only the label and result', () => {
  const { ctx, alerts, policy, sent } = fixture();
  assert.equal(alerts.start({ title: 'Build' }).code, 409);
  policy(true);
  const result = alerts.start({ title: '  Build  ', command: 'local-only arguments' });
  assert.equal(result.code, 200);
  const { id } = result.body;
  assert.match(id, /^[a-f0-9]{32}$/);
  policy(true); // an unchanged policy refresh keeps existing watches
  assert.equal(alerts.finish({ id, ok: true, output: 'local-only output' }).code, 200);
  assert.equal(alerts.finish({ id, ok: true }).code, 409);
  assert.deepEqual(sent, [[ctx.ws, { t: T.TASK_ALERT, id, title: 'Build', ok: true }]]);
});

test('revoked, foreign and replaced sockets never inherit an alert', () => {
  const { peer, ctx, alerts, policy, sent } = fixture();
  const ws = ctx.ws;
  policy(true, { readyState: 1 });
  assert.equal(alerts.start({ title: 'Build' }).code, 409);
  policy(true);
  assert.equal(alerts.start({ title: 'Build\nLog' }).code, 400);
  const first = alerts.start({ title: 'Build' }).body.id;
  policy(false);
  policy(true);
  assert.equal(alerts.finish({ id: first, ok: true }).code, 409);

  const second = alerts.start({ title: 'Build' }).body.id;
  ctx.ws = { readyState: 1 };
  peer.emit('transport', ctx);
  policy(true, ws);
  assert.equal(alerts.start({ title: 'Build' }).code, 409);
  policy(true);
  assert.equal(alerts.finish({ id: second, ok: false }).code, 409);
  assert.deepEqual(sent, []);
});

test('cancel releases pending watch slots without notifying the phone', () => {
  const { alerts, policy, sent } = fixture();
  policy(true);
  const { id } = alerts.start({ title: 'Build' }).body;
  assert.equal(alerts.cancel({ id: 'invalid' }).code, 400);
  assert.equal(alerts.cancel({ id }).code, 200);
  assert.equal(alerts.tasks.size, 0);
  assert.equal(alerts.finish({ id, ok: true }).code, 409);
  assert.deepEqual(sent, []);
});

test('a revoked watch cannot fill capacity for phones outside its original recipients', () => {
  const server = new EventEmitter();
  const a = { os: OS.IOS, deviceId: 'a', authed: true, ws: { readyState: 1 } };
  const b = { os: OS.IOS, deviceId: 'b', authed: true, ws: { readyState: 1 } };
  server.clients = new Map([['a', a], ['b', b]]);
  const alerts = new TaskAlerts(server);
  const policy = (ctx, on) => server.emit('message', { t: T.TASK_ALERT_POLICY, on }, ctx, ctx.ws);
  policy(a, true);
  const ids = Array.from({ length: 32 }, () => alerts.start({ title: 'Local job' }).body.id);
  assert.equal(alerts.start({ title: 'Full' }).code, 429);
  policy(b, true);
  policy(a, false);
  assert.equal(alerts.finish({ id: ids[0], ok: true }).code, 409);
  assert.equal(alerts.tasks.size, 0);
  assert.equal(alerts.start({ title: 'New watch' }).code, 200);
});

test('Windows launch resolves PATH executables directly and quotes argument boundaries for batch files', () => {
  const { windowsCommand } = require('../twindesk-notify');
  const cwd = 'C:\\work';
  const env = { Path: 'C:\\Program Files\\Tools', PATHEXT: '.EXE;.CMD' };
  const args = ['two words', '', 'a "quote"', 'C:\\folder with space\\'];
  const tool = 'C:\\Program Files\\Tools\\tool.EXE';
  assert.deepEqual(windowsCommand('tool', args, env, cwd, f => f === tool), { command: tool, args });
  const batch = windowsCommand('run', args, env, cwd, f => f.endsWith('\\run.CMD'));
  assert.equal(batch.command, 'cmd.exe');
  assert.equal(batch.windowsVerbatimArguments, true);
  assert.deepEqual(batch.args.slice(0, 4), ['/d', '/v:off', '/s', '/c']);
  assert.ok(batch.args[4].includes('^"two^ words^" ^"^"'));
});

function runNotify(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [NOTIFY_SCRIPT, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.once('error', reject);
    child.once('close', (status, signal) => resolve({ status, signal, stdout, stderr }));
  });
}

test('twindesk-notify wrapper delivers completion, preserves exit code, and cancels on interrupt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-task-alerts-'));
  const { alerts, policy, sent } = fixture();
  policy(true);
  const api = new LocalApi({ dir, actions: { status: () => ({ connected: true, device: 'Phone' }), send: () => 'sent', clipboard: () => {}, taskAlerts: alerts } });
  try {
    await api.start();
    const env = { ...process.env, MACSHARE_PROFILE: dir };

    const okRun = await runNotify(['--title', '  Build  ', '--', process.execPath, '-e', 'process.exit(0)'], env);
    assert.equal(okRun.status, 0);
    assert.equal(sent.length, 1);
    assert.equal(sent[0][1].t, T.TASK_ALERT);
    assert.equal(sent[0][1].title, 'Build');
    assert.equal(sent[0][1].ok, true);

    const failRun = await runNotify(['--title', 'Tests', '--', process.execPath, '-e', 'process.exit(7)'], env);
    assert.equal(failRun.status, 7);
    assert.equal(sent.length, 2);
    assert.equal(sent[1][1].title, 'Tests');
    assert.equal(sent[1][1].ok, false);

    const badTitle = await runNotify(['--title', 'A\u202eB', '--', process.execPath, '-e', 'process.exit(0)'], env);
    assert.equal(badTitle.status, 2);
    assert.equal(sent.length, 2);

    const noApi = await runNotify(['--title', 'Offline', '--', process.execPath, '-e', 'process.exit(5)'], {
      ...process.env, MACSHARE_PROFILE: path.join(dir, 'missing'),
    });
    assert.equal(noApi.status, 5);
    assert.match(noApi.stderr, /Local API/);

    // Interrupting the wrapper cancels its pending watch slot without sending an alert.
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [NOTIFY_SCRIPT, '--title', 'Long build', '--', process.execPath, '-e', 'console.log("ready"); setInterval(() => {}, 1000)'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('ready')) child.kill('SIGTERM');
      });
      child.once('error', reject);
      child.once('close', (code, signal) => {
        try {
          assert.equal(code, null);
          assert.equal(signal, 'SIGTERM');
          resolve();
        } catch (e) { reject(e); }
      });
    });
    assert.equal(sent.length, 2, 'interrupted run does not alert the phone');
    // (Windows has no SIGTERM: kill() ends the wrapper outright, so it can't cancel; its slot ages out after a day)
    if (process.platform !== 'win32') assert.equal(alerts.tasks.size, 0, 'interrupted run releases its pending watch slot');
  } finally {
    await api.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Windows, Linux and every Multi-device app: the phones are clients of a server that emits
// 'message' (msg, ctx, ws); a session may also have a fallback socket (ctx.alt).
test('a server with several phones: each phone that asked gets the alert, on its own session', () => {
  const server = new EventEmitter();
  const sent = [];
  server.send = (ctx, m) => sent.push([ctx.deviceId, m]);
  const alerts = new TaskAlerts(); // the Local API comes before the server on Windows and Linux
  assert.equal(alerts.start({ title: 'Build' }).code, 409);
  alerts.attach(server);
  const phone = (id) => ({ os: OS.ANDROID, deviceId: id, authed: true, ws: { readyState: 1 }, alt: null });
  const a = phone('a'), b = phone('b'), pc = { ...phone('pc'), os: OS.WIN };
  server.emit('message', { t: T.TASK_ALERT_POLICY, on: true }, pc, pc.ws); // a computer never asks
  assert.equal(alerts.start({ title: 'Build' }).code, 409);
  server.emit('message', { t: T.TASK_ALERT_POLICY, on: true }, a, a.ws);
  a.alt = { readyState: 1 };
  server.emit('message', { t: T.TASK_ALERT_POLICY, on: true }, b, { readyState: 1 }); // not b's socket
  server.emit('message', { t: T.TASK_ALERT_POLICY, on: true }, b, b.ws);
  const { id } = alerts.start({ title: 'Build' }).body;
  assert.equal(alerts.finish({ id, ok: true }).code, 200);
  assert.deepEqual(sent.map((x) => x[0]).sort(), ['a', 'b']);
  // a goes; b stays, so watches stay
  const second = alerts.start({ title: 'Tests' }).body.id;
  a.ws.readyState = 3;
  server.emit('closed', a);
  assert.equal(alerts.finish({ id: second, ok: false }).code, 200);
  assert.deepEqual(sent.slice(2).map((x) => x[0]), ['b']);
  // b says no: nobody left, watches go
  const third = alerts.start({ title: 'Lint' }).body.id;
  server.emit('message', { t: T.TASK_ALERT_POLICY, on: false }, b, b.ws);
  assert.equal(alerts.tasks.size, 0);
  assert.equal(alerts.finish({ id: third, ok: true }).code, 409);
});

test('the Local API writes a launcher that runs the wrapper with this runtime', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-task-launch-'));
  const dir = path.join(root, "profile's $name & friends");
  fs.mkdirSync(dir);
  const server = new EventEmitter();
  const sent = [];
  server.send = (ctx, m) => sent.push(m);
  const alerts = new TaskAlerts(server);
  const ctx = { os: OS.ANDROID, deviceId: 'p', authed: true, ws: { readyState: 1 } };
  server.emit('message', { t: T.TASK_ALERT_POLICY, on: true }, ctx, ctx.ws);
  const api = new LocalApi({ dir, actions: { status: () => ({}), send: () => null, clipboard: () => {}, taskAlerts: alerts } });
  try {
    await api.start();
    const launcher = api.view().notify;
    assert.ok(launcher && fs.existsSync(launcher));
    const fixtureArgs = ['two words', 'a&b', '$name', 'literal "quote"', '', '-ErrorAction', 'literal'];
    const script = path.join(dir, 'child.js');
    fs.writeFileSync(script, `const valid = JSON.stringify(process.argv.slice(2)) === ${JSON.stringify(JSON.stringify(fixtureArgs))}
      && !process.env.ELECTRON_RUN_AS_NODE && !process.env.TWINDESK_NOTIFY_ARGV;
      console.log('fixture output');
      process.exitCode = valid ? 3 : 9;`);
    const args = ['--title', 'Shim', process.execPath, script, ...fixtureArgs];
    const env = { ...process.env };
    if (process.platform === 'darwin') {
      env.MACSHARE_PROFILE = dir;
      env.TWINDESK_PROFILE = path.join(dir, 'different-profile');
    }
    const command = api.view().notifyCommand;
    let shell, shellArgs;
    if (process.platform === 'win32') {
      shell = 'powershell.exe';
      const quote = arg => "'" + arg.replaceAll("'", "''") + "'";
      const joined = args.map(arg => arg === '-ErrorAction' ? arg : quote(arg)).join(' ');
      const output = quote(path.join(root, 'stdout.txt'));
      const body = [
        "$ErrorActionPreference = 'Continue'",
        `${command} ${joined} > ${output} 2>$null`,
        '$success = $?; $code = $LASTEXITCODE',
        `if ($success -or $code -ne 3 -or (Get-Content -LiteralPath ${output}) -ne 'fixture output') { exit 10 }`,
        'exit $code',
      ].join('\n');
      shellArgs = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(body, 'utf16le').toString('base64')];
    } else {
      shell = '/bin/sh';
      shellArgs = ['-c', command + ' "$@"', 'twindesk-notify-fixture', ...args];
    }
    const r = await new Promise((resolve, reject) => {
      const c = spawn(shell, shellArgs, { env, stdio: 'ignore' });
      c.once('error', reject);
      c.once('close', resolve);
    });
    assert.equal(r, 3, 'the copied command preserves its path, argv, exit code and child environment');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].title, 'Shim');
    assert.equal(sent[0].ok, false);
    if (process.platform !== 'win32') {
      // Exercise the argument bridge in the real Node entry point on this host as well.
      env.TWINDESK_NOTIFY_ARGV = JSON.stringify(args);
      const bridged = await new Promise((resolve, reject) => {
        const c = spawn(process.execPath, [path.join(dir, 'bin', 'twindesk-notify.js')], { env, stdio: 'ignore' });
        c.once('error', reject);
        c.once('close', resolve);
      });
      assert.equal(bridged, 3);
      assert.equal(sent.length, 2);
      const platform = Object.getOwnPropertyDescriptor(process, 'platform');
      try {
        Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
        api._launcher();
      } finally { Object.defineProperty(process, 'platform', platform); }
      const shim = fs.readFileSync(api.view().notify, 'utf8');
      assert.match(api.view().notifyCommand, /Get-Content -LiteralPath .*profile''s \$name & friends/);
      assert.match(api.view().notifyCommand, /\) --$/);
      assert.match(shim, /ValueFromRemainingArguments=\$true/);
      assert.match(shim, /TWINDESK_NOTIFY_ARGV = ConvertTo-Json -Compress -InputObject \$commandArgs/);
      assert.match(shim, /\| Write-Output/);
      assert.match(shim, /\$PSCmdlet\.WriteError/);
      assert.doesNotMatch(shim, /%\*|\$input\b/);
    }
    await api.stop();
    assert.equal(api.view().notify, '');
  } finally {
    await api.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
