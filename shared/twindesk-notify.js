#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// twindesk-notify [--title LABEL] [--] command [args...]
// Runs a command here, then tells the connected phones with Task alerts on whether it worked.
// General › Local API writes this file and a launcher beside it (bin/ in TwinDesk's folder): the
// launcher runs it with TwinDesk's own runtime (ELECTRON_RUN_AS_NODE), so no Node.js is needed.
// The API's address and key are read from local-api.json in the folder above, on every call.
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const TIMEOUT_MS = 2000;
const MAX_REPLY = 4096;
const API_ERRORS = new Set([
  'Connect a phone and turn on Task alerts on it',
  'Task alert session ended; start a new watch',
  'Too many pending task alerts',
  'Invalid task label',
  'Invalid task alert',
  'Local API restarted',
]);

function argumentsOf(argv) {
  let title = 'Terminal task';
  let offset = 0;
  if (argv[0] === '--title') {
    title = argv[1]?.trim();
    offset = 2;
  }
  if (argv[offset] === '--') offset++;
  if (!title || title.length > 80 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(title) || !argv[offset]) {
    throw new Error('Usage: twindesk-notify [--title LABEL] [--] command [args...]');
  }
  return { title, command: argv[offset], args: argv.slice(offset + 1) };
}

// Match the Mac app's profile override. Without it the generated launcher uses the profile
// enclosing its bin directory, and the bundled Mac script passes its resolved profile explicitly.
function apiFile(profileOverride) {
  const override = process.platform === 'darwin' ? process.env.MACSHARE_PROFILE
    : process.env.TWINDESK_PROFILE || process.env.MACSHARE_PROFILE;
  const profile = profileOverride || override;
  return path.join(profile || path.join(__dirname, '..'), 'local-api.json');
}

function endpoint(profile) {
  let value;
  try {
    const file = apiFile(profile);
    if (fs.statSync(file).size > MAX_REPLY) throw new Error('size');
    value = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new Error('Turn on General › Local API in TwinDesk to send task alerts.');
  }
  let url;
  try { url = new URL(value.url); } catch { throw new Error('The Local API address is invalid.'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password ||
      url.pathname !== '/v1/' || url.search || url.hash || !Number.isInteger(value.port) ||
      value.port < 1 || value.port > 65535 || Number(url.port) !== value.port ||
      typeof value.key !== 'string' || !/^[0-9a-f]{48}$/i.test(value.key)) {
    throw new Error('The Local API address or key is invalid.');
  }
  return { url, key: value.key };
}

function post(profile, route, body) {
  const { url, key } = endpoint(profile);
  const payload = Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const request = http.request(new URL('task-alert/' + route, url), {
      method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'content-length': payload.length },
    }, response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_REPLY) return request.destroy(new Error('The Local API reply was too large.'));
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        let reply;
        try { reply = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch { return reject(new Error('The Local API reply was invalid.')); }
        if (API_ERRORS.has(reply?.error)) return reject(new Error(reply.error + '.'));
        if (response.statusCode !== 200) return reject(new Error('The Local API rejected the task alert (HTTP ' + response.statusCode + ').'));
        if (reply?.ok !== true) return reject(new Error('The task alert was refused. Check the phone connection and task alert setting.'));
        resolve(reply);
      });
    });
    const timer = setTimeout(() => request.destroy(new Error('The Local API request timed out.')), TIMEOUT_MS);
    request.on('close', () => clearTimeout(timer));
    request.on('error', error => reject(error.code ? new Error('The Local API could not be reached (' + error.code + ').') : error));
    request.end(payload);
  });
}

function executableFile(file) {
  try { return fs.statSync(file).isFile(); }
  catch { return false; }
}

function windowsCommand(command, argv, env, cwd, isFile = executableFile) {
  const variable = (name) => env[Object.keys(env).find((key) => key.toLowerCase() === name)];
  const suffix = path.win32.extname(command);
  const extensions = suffix ? [''] : (variable('pathext') || '.COM;.EXE;.BAT;.CMD').split(';')
    .filter((ext) => /^\.(com|exe|bat|cmd)$/i.test(ext));
  const dirs = /[\\/:]/.test(command) ? [cwd] : [cwd, ...(variable('path') || '').split(';')];
  let file;
  for (const dir of dirs) {
    const base = path.win32.resolve(cwd, dir.replace(/^"|"$/g, ''), command);
    file = extensions.map((ext) => base + ext).find(isFile);
    if (file) break;
  }
  if (!file || !/\.(cmd|bat)$/i.test(file)) return { command: file || command, args: argv };
  const escape = (arg) => arg.replace(/[()%!^"'<>|&;,[\] *?]/g, '^$&');
  const shim = /\\node_modules\\\.bin\\[^\\]+\.cmd$/i.test(file);
  const args = argv.map((arg) => {
    const quoted = '"' + arg.replace(/\\*("|$)/g, (part, end) =>
      end ? part.slice(0, -1).repeat(2) + '\\"' : part.repeat(2)) + '"';
    const escaped = escape(quoted);
    return shim ? escape(escaped) : escaped;
  });
  return { command: variable('comspec') || 'cmd.exe', args: ['/d', '/v:off', '/s', '/c', '"' + [escape(file), ...args].join(' ') + '"'],
    windowsVerbatimArguments: true };
}

async function run(argv, profile) {
  const options = argumentsOf(argv);
  let child = null;
  let interrupted = null;
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const handlers = new Map(signals.map(signal => [signal, () => {
    interrupted ||= signal;
    // On an interactive terminal, Ctrl-C delivers SIGINT to the whole foreground process group;
    // sending it again can force-abort tools that treat a second SIGINT as immediate termination.
    if (signal === 'SIGINT' && process.stdin.isTTY) return;
    if (child && child.pid && child.exitCode === null && child.signalCode === null) child.kill(signal);
  }]));
  for (const [signal, handler] of handlers) process.on(signal, handler);
  let id = null;
  let result;
  const cancelWatch = async () => {
    if (!id) return;
    const pending = id;
    id = null;
    try { await post(profile, 'cancel', { id: pending }); } catch { /* Best-effort slot cleanup. */ }
  };
  try {
    try {
      const reply = await post(profile, 'start', { title: options.title });
      if (typeof reply.id !== 'string' || !/^[0-9a-f]{32}$/.test(reply.id)) throw new Error('The Local API returned an invalid task id.');
      id = reply.id;
    } catch (error) { console.error('TwinDesk task alert: ' + error.message); }
    if (interrupted) {
      await cancelWatch();
      return { signal: interrupted };
    }
    result = await new Promise(resolve => {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE; // TwinDesk's runtime runs this as Node; the command gets the person's own environment
      const cwd = process.platform === 'win32' ? env.TWINDESK_NOTIFY_CWD || process.cwd() : process.cwd();
      delete env.TWINDESK_NOTIFY_CWD;
      delete env.TWINDESK_NOTIFY_ARGV;
      const launch = process.platform === 'win32' ? windowsCommand(options.command, options.args, env, cwd) : options;
      child = spawn(launch.command, launch.args, { cwd, stdio: 'inherit', windowsVerbatimArguments: launch.windowsVerbatimArguments, env });
      child.once('error', error => {
        console.error('TwinDesk task: command could not start (' + (error.code || 'spawn error') + ').');
        resolve({ code: error.code === 'ENOENT' ? 127 : 126 });
      });
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
    if (id && !interrupted) {
      try { await post(profile, 'finish', { id, ok: result.code === 0 && !result.signal }); }
      catch (error) { console.error('TwinDesk task alert: ' + error.message); }
    } else if (interrupted) {
      await cancelWatch();
    }
    return interrupted ? { signal: interrupted } : result;
  } finally {
    for (const [signal, handler] of handlers) process.removeListener(signal, handler);
  }
}

function main(argv = process.argv.slice(2), profile) {
  return run(argv, profile).then(result => {
    if (result.signal) process.kill(process.pid, result.signal);
    else process.exitCode = result.code ?? 1;
  }).catch(error => { console.error(error.message); process.exitCode = 2; });
}

if (require.main === module) {
  const encoded = process.env.TWINDESK_NOTIFY_ARGV;
  if (encoded === undefined) main();
  else {
    try {
      const argv = JSON.parse(encoded);
      if (!Array.isArray(argv) || argv.some(arg => typeof arg !== 'string')) throw new Error();
      main(argv);
    } catch {
      console.error('Invalid TwinDesk task alert arguments.');
      process.exitCode = 2;
    }
  }
}
module.exports = { main, windowsCommand };
