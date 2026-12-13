// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// network/build.sh's cache, through the real script with a stub Go toolchain (no compile):
// a warm entry is used, a warm entry without this mode's payload fails early, a dangling own
// link is repaired, and a foreign link is refused. Darwin only (mac mode names xcodebuild).
// Run with: node --test mac/test/network-cache.js
'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const repo = path.join(__dirname, '..', '..');
const buildSh = path.join(repo, 'network', 'build.sh');

function checkout() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'network-cache-'));
  const root = path.join(tmp, 'checkout');
  const bin = path.join(tmp, 'bin');
  const goroot = path.join(tmp, 'goroot');
  fs.mkdirSync(path.join(root, 'network'), { recursive: true });
  fs.mkdirSync(bin);
  fs.mkdirSync(goroot);
  fs.writeFileSync(path.join(goroot, 'LICENSE'), 'fixture license\n');
  fs.copyFileSync(buildSh, path.join(root, 'network', 'build.sh'));
  fs.writeFileSync(path.join(root, 'network', 'go.mod'), 'module fixture\n');
  fs.writeFileSync(path.join(root, 'network', 'go.sum'), '');
  // A Go that proves a version, writes the requested output and keeps the notices' sources.
  fs.writeFileSync(path.join(bin, 'go'), `#!/bin/bash
if [ "$1" = version ]; then echo 'go version go1.27.5 fixture'; exit 0; fi
if [ "$1" = env ]; then echo '${goroot}'; exit 0; fi
if [ "$1" = mod ]; then exit 0; fi
if [ "$1" = list ]; then exit 0; fi
if [ "$1" = build ]; then
  while [ "$#" -gt 0 ]; do
    if [ "$1" = -o ]; then shift; echo payload > "$1"; break; fi
    shift
  done
  exit 0
fi
exit 0
`, { mode: 0o755 });
  return { tmp, root, bin, cache: path.join(tmp, 'cache'), out: path.join(tmp, 'out') };
}

function run(ctx) {
  const r = spawnSync('bash', [path.join(ctx.root, 'network', 'build.sh'), 'mac', 'arm64', ctx.out], {
    env: {
      PATH: `${ctx.bin}${path.delimiter}${process.env.PATH}`,
      HOME: ctx.tmp,
      TWINDESK_NETWORK_CACHE: ctx.cache,
    },
    encoding: 'utf8',
    timeout: 120000,
  });
  return { status: r.status, text: (r.stdout || '') + (r.stderr || '') };
}

const cachedEntry = (ctx) => {
  // The stage directories stay after a publish; the entry is the one link.
  const entries = fs.readdirSync(ctx.cache).filter((n) => !n.startsWith('.lock.') && fs.lstatSync(path.join(ctx.cache, n)).isSymbolicLink());
  assert.equal(entries.length, 1, 'one cache link');
  return path.join(ctx.cache, entries[0]);
};

test('the network cache is used only when it is whole and is repaired when it is ours', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  const ctx = checkout();
  try {
    // A cold build publishes a link to its payload.
    let r = run(ctx);
    assert.equal(r.status, 0, r.text);
    let entry = cachedEntry(ctx);
    assert.ok(fs.lstatSync(entry).isSymbolicLink(), 'the entry is a link');
    assert.ok(fs.existsSync(path.join(entry, 'NetworkNotices.txt')));
    assert.ok(fs.existsSync(path.join(ctx.out, 'twindesk-network')));

    // A warm hit is used, not rebuilt (the payload is there).
    fs.rmSync(ctx.out, { recursive: true, force: true });
    r = run(ctx);
    assert.equal(r.status, 0, r.text);

    // A warm entry without this mode's payload fails early with what to do.
    fs.rmSync(path.join(entry, 'twindesk-network'));
    r = run(ctx);
    assert.notEqual(r.status, 0);
    assert.match(r.text, /has no mac payload; remove it, or set TWINDESK_NETWORK_CACHE/);

    // Our own dangling link is repaired: the payload is gone, the link points inside the cache.
    fs.rmSync(fs.readlinkSync(entry), { recursive: true, force: true });
    r = run(ctx);
    assert.equal(r.status, 0, r.text);
    entry = cachedEntry(ctx);
    assert.ok(fs.existsSync(path.join(entry, 'twindesk-network')), 'repaired and republished');

    // A foreign link is refused and left alone.
    const elsewhere = fs.mkdtempSync(path.join(ctx.tmp, 'foreign-'));
    fs.writeFileSync(path.join(elsewhere, 'NetworkNotices.txt'), 'x\n');
    fs.rmSync(entry);
    fs.symlinkSync(elsewhere, entry);
    r = run(ctx);
    assert.notEqual(r.status, 0);
    assert.match(r.text, /Refusing to use/);
    assert.equal(fs.readlinkSync(entry), elsewhere, 'the foreign link is untouched');
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
});
