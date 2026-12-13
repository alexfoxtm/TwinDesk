// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// network/build.sh's cache, through the real script with stub toolchains (no compile):
// a warm entry is used only when it is whole, an empty payload is refused, a dangling own link
// is repaired, a foreign link is refused and left alone, and a signal while merely waiting for
// the lock never removes another publisher's lock. Darwin only (mac mode names xcodebuild).
// Run with: node --test mac/test/network-cache.js
'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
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
  const tool = (name, body) => fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  // A Go that proves a version, writes the requested output and keeps the notices' sources.
  tool('go', `#!/bin/bash
if [ "$1" = version ]; then echo 'go version go1.27.5 fixture'; exit 0; fi
if [ "$1" = env ]; then echo '${goroot}'; exit 0; fi
if [ "$1" = mod ] || [ "$1" = list ]; then exit 0; fi
if [ "$1" = build ]; then
  while [ "$#" -gt 0 ]; do
    if [ "$1" = -o ]; then shift; echo payload > "$1"; break; fi
    shift
  done
  exit 0
fi
exit 0
`);
  // The iOS slice tools: a fake xcframework with one real archive file inside.
  tool('xcodebuild', `#!/bin/bash
if [ "$1" = -version ]; then echo 'Xcode fixture'; exit 0; fi
if [ "$1" = -create-xcframework ]; then
  out=""; prev=""
  for a in "$@"; do [ "$prev" = -output ] && out="$a"; prev="$a"; done
  mkdir -p "$out/ios-arm64" "$out/ios-arm64_x86_64-simulator"
  echo archive > "$out/ios-arm64/libCTwinDeskNetwork.a"
  echo archive > "$out/ios-arm64_x86_64-simulator/libCTwinDeskNetwork.a"
  echo '<plist/>' > "$out/Info.plist"
  exit 0
fi
exit 0
`);
  tool('xcrun', `#!/bin/bash
case "$*" in
  *--find\\ clang*) echo /usr/bin/clang ;;
  *--show-sdk-path*) echo / ;;
  lipo*) out=""; prev=""
         for a in "$@"; do [ "$prev" = -output ] && out="$a"; prev="$a"; done
         [ -z "$out" ] || echo archive > "$out" ;;
esac
exit 0
`);
  return { tmp, root, bin, cache: path.join(tmp, 'cache'), out: path.join(tmp, 'out') };
}

function run(ctx, mode = 'mac') {
  const args = mode === 'ios' ? ['ios'] : ['mac', 'arm64', ctx.out];
  const r = spawnSync('bash', [path.join(ctx.root, 'network', 'build.sh'), ...args], {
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

// The stage directories stay after a publish; the entry is the one link.
const cachedLink = (ctx) => {
  const links = fs.readdirSync(ctx.cache)
    .filter((n) => !n.startsWith('.lock.') && fs.lstatSync(path.join(ctx.cache, n)).isSymbolicLink());
  assert.equal(links.length, 1, 'one cache link');
  return path.join(ctx.cache, links[0]);
};

test('the network cache is used only when it is whole and is repaired when it is ours', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  const ctx = checkout();
  try {
    // A cold build publishes a link to its payload.
    let r = run(ctx);
    assert.equal(r.status, 0, r.text);
    let entry = cachedLink(ctx);
    assert.ok(fs.lstatSync(entry).isSymbolicLink(), 'the entry is a link');
    assert.ok(fs.existsSync(path.join(entry, 'NetworkNotices.txt')));
    assert.ok(fs.existsSync(path.join(ctx.out, 'twindesk-network')));

    // A warm hit is used, not rebuilt.
    fs.rmSync(ctx.out, { recursive: true, force: true });
    r = run(ctx);
    assert.equal(r.status, 0, r.text);

    // A warm entry whose payload is missing, or empty, fails early with what to do.
    const payload = path.join(entry, 'twindesk-network');
    fs.rmSync(payload);
    fs.mkdirSync(payload); // a directory wearing the binary's name
    r = run(ctx);
    assert.notEqual(r.status, 0);
    assert.match(r.text, /has no mac payload/);
    fs.rmdirSync(payload);
    for (const spoil of [
      () => fs.rmSync(payload),
      () => fs.truncateSync(payload, 0),
    ]) {
      fs.writeFileSync(payload, 'payload\n');
      spoil();
      r = run(ctx);
      assert.notEqual(r.status, 0);
      assert.match(r.text, /has no mac payload; remove it, or set TWINDESK_NETWORK_CACHE/);
    }

    // Our own dangling link is repaired: the payload is gone, the link points inside the cache.
    fs.rmSync(fs.readlinkSync(entry), { recursive: true, force: true });
    r = run(ctx);
    assert.equal(r.status, 0, r.text);
    entry = cachedLink(ctx);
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

test('a warm xcframework must hold a real archive, not just the directory', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  const ctx = checkout();
  try {
    let r = run(ctx, 'ios');
    assert.equal(r.status, 0, r.text);
    const entry = cachedLink(ctx);
    const xcf = path.join(entry, 'CTwinDeskNetwork.xcframework');
    assert.ok(fs.existsSync(path.join(xcf, 'ios-arm64/libCTwinDeskNetwork.a')), 'the cold build published an archive');
    // Empty directory, a directory wearing the archive's name, and no metadata: all refused.
    const restore = () => {
      fs.rmSync(xcf, { recursive: true, force: true });
      for (const slice of ['ios-arm64', 'ios-arm64_x86_64-simulator']) {
        fs.mkdirSync(path.join(xcf, slice), { recursive: true });
        fs.writeFileSync(path.join(xcf, slice, 'libCTwinDeskNetwork.a'), 'archive\n');
      }
      fs.writeFileSync(path.join(xcf, 'Info.plist'), '<plist/>\n');
    };
    const archive = path.join(xcf, 'ios-arm64/libCTwinDeskNetwork.a');
    for (const spoil of [
      () => { fs.rmSync(xcf, { recursive: true, force: true }); fs.mkdirSync(xcf); },
      () => { fs.rmSync(archive, { force: true }); fs.mkdirSync(archive); },
      () => { fs.rmSync(path.join(xcf, 'Info.plist')); },
      // Two simulator archives and no device one: both slices are promised.
      () => {
        fs.rmSync(path.join(xcf, 'ios-arm64'), { recursive: true, force: true });
        fs.cpSync(path.join(xcf, 'ios-arm64_x86_64-simulator'), path.join(xcf, 'ios-arm64_x86_64-simulator2'), { recursive: true });
      },
    ]) {
      restore();
      spoil();
      r = run(ctx, 'ios');
      assert.notEqual(r.status, 0);
      assert.match(r.text, /has no ios payload/);
    }
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
});

test('an abandoned or dead lock is taken, a live one is not', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  const ctx = checkout();
  try {
    let r = run(ctx);
    assert.equal(r.status, 0, r.text);
    const key = path.basename(cachedLink(ctx));
    const lockdir = path.join(ctx.cache, `.lock.${key}`);
    const env = {
      PATH: `${ctx.bin}${path.delimiter}${process.env.PATH}`,
      HOME: ctx.tmp,
      TWINDESK_NETWORK_CACHE: ctx.cache,
      TWINDESK_NETWORK_LOCK_WAIT: '5',
    };
    const runShort = () => {
      const out = spawnSync('bash', [path.join(ctx.root, 'network', 'build.sh'), 'mac', 'arm64', ctx.out], { env, encoding: 'utf8', timeout: 120000 });
      return { status: out.status, text: (out.stdout || '') + (out.stderr || '') };
    };
    fs.rmSync(path.join(ctx.cache, key)); // it has to publish, so it has to take the lock
    // No owner: made but never booked (a kill in between). Taken after the grace.
    fs.mkdirSync(lockdir);
    r = runShort();
    assert.equal(r.status, 0, r.text);
    // A dead owner: its process is gone.
    fs.rmSync(lockdir, { recursive: true, force: true });
    fs.rmSync(path.join(ctx.cache, key));
    fs.mkdirSync(lockdir);
    fs.writeFileSync(path.join(lockdir, 'owner'), '999999 token\n');
    r = runShort();
    assert.equal(r.status, 0, r.text);
    // A live owner (this test process): never touched, and the build gives up.
    fs.rmSync(lockdir, { recursive: true, force: true });
    fs.rmSync(path.join(ctx.cache, key));
    fs.mkdirSync(lockdir);
    fs.writeFileSync(path.join(lockdir, 'owner'), `${process.pid} token\n`);
    r = runShort();
    assert.notEqual(r.status, 0);
    assert.match(r.text, /Another build holds/);
    assert.equal(fs.readFileSync(path.join(lockdir, 'owner'), 'utf8'), `${process.pid} token\n`, 'the live owner\'s lock is untouched');
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
});

test('a kill during a build never leaves a dangling published entry', { skip: process.platform !== 'darwin', timeout: 300000 }, async () => {
  const ctx = checkout();
  try {
    for (let i = 0; i < 3; i++) {
      fs.rmSync(ctx.cache, { recursive: true, force: true }); // cold every time
      const child = spawn('bash', [path.join(ctx.root, 'network', 'build.sh'), 'mac', 'arm64', ctx.out], {
        env: { PATH: `${ctx.bin}${path.delimiter}${process.env.PATH}`, HOME: ctx.tmp, TWINDESK_NETWORK_CACHE: ctx.cache },
        stdio: 'ignore',
      });
      const exited = new Promise((resolve) => child.on('exit', resolve));
      // Kill right after the cache link first appears (the post-publish window), or after a while.
      const until = Date.now() + 5000;
      while (Date.now() < until) {
        const link = fs.existsSync(ctx.cache)
          ? fs.readdirSync(ctx.cache).find((n) => { try { return fs.lstatSync(path.join(ctx.cache, n)).isSymbolicLink(); } catch { return false; } })
          : null;
        if (link) break;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      child.kill('SIGTERM');
      await exited;
      const links = fs.existsSync(ctx.cache)
        ? fs.readdirSync(ctx.cache).filter((n) => { try { return fs.lstatSync(path.join(ctx.cache, n)).isSymbolicLink(); } catch { return false; } })
        : [];
      for (const n of links) {
        const link = path.join(ctx.cache, n);
        assert.ok(fs.existsSync(link), `round ${i}: the published entry ${n} still points at a real payload`);
      }
      // And the next build is not blocked by a stale lock.
      const r = run(ctx);
      assert.equal(r.status, 0, r.text);
    }
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
});

test('two builds recovering one stale lock never take a lock the other booked', { skip: process.platform !== 'darwin', timeout: 600000 }, async () => {
  const ctx = checkout();
  try {
    let r = run(ctx);
    assert.equal(r.status, 0, r.text);
    const key = path.basename(cachedLink(ctx));
    const lockdir = path.join(ctx.cache, `.lock.${key}`);
    // rm yields before removing: it stands in for a process preempted between reading an
    // owner and removing the lock it judged abandoned, which widens the recovery window.
    fs.writeFileSync(path.join(ctx.bin, 'rm'), '#!/bin/bash\nsleep 0.3\nexec /bin/rm "$@"\n', { mode: 0o755 });

    const env = {
      PATH: `${ctx.bin}${path.delimiter}${process.env.PATH}`,
      HOME: ctx.tmp,
      TWINDESK_NETWORK_CACHE: ctx.cache,
      TWINDESK_NETWORK_LOCK_WAIT: '60',
    };
    const spawnBuild = (buildEnv = env) => {
      const child = spawn('bash', [path.join(ctx.root, 'network', 'build.sh'), 'mac', 'arm64', ctx.out], { env: buildEnv });
      child.text = '';
      child.stdout.on('data', (d) => { child.text += d; });
      child.stderr.on('data', (d) => { child.text += d; });
      return child;
    };
    const resolves = () => {
      try { const link = cachedLink(ctx); return fs.existsSync(path.join(link, 'NetworkNotices.txt')); } catch { return false; }
    };
    // Our own dangling link, inside the cache: the winner has to repair it before it publishes,
    // which is the check-then-unlink the lock exists to serialize.
    const dangling = () => {
      const gone = path.join(ctx.cache, 'gone');
      fs.rmSync(gone, { recursive: true, force: true });
      fs.mkdirSync(gone);
      fs.rmSync(path.join(ctx.cache, key), { force: true });
      fs.symlinkSync(gone, path.join(ctx.cache, key));
      fs.rmdirSync(gone);
    };

    for (const kind of ['dead owner', 'no owner']) {
      for (let round = 0; round < 3; round++) {
        fs.rmSync(lockdir, { recursive: true, force: true });
        dangling();
        fs.mkdirSync(lockdir);
        if (kind === 'dead owner') fs.writeFileSync(path.join(lockdir, 'owner'), '999999 token\n');
        const first = spawnBuild();
        await new Promise((resolve) => setTimeout(resolve, 150)); // it is in the recovery branch by now
        const second = spawnBuild();
        const exits = Promise.all([first, second].map((child) => new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })))));

        // Sample the lock while both run: a lock booked by a live process must not be removed
        // or re-booked under it before that process has published.
        const stolen = [];
        let last = null;
        const timer = setInterval(() => {
          let cur = null;
          try { cur = fs.readFileSync(path.join(lockdir, 'owner'), 'utf8').trim() || null; } catch { cur = null; }
          if (last && last !== cur) {
            let alive = false;
            try { process.kill(parseInt(last, 10), 0); alive = true; } catch {}
            if (alive && !resolves()) stolen.push(`${last} -> ${cur || 'removed'}`);
          }
          last = cur;
        }, 1);
        const [a, b] = await exits;
        clearInterval(timer);

        assert.deepEqual(stolen, [], `${kind} round ${round}: a live lock was taken: ${stolen.join(', ')}`);
        assert.equal(a.code, 0, `${kind} round ${round}: first build exit ${a.code} ${a.signal}`);
        assert.equal(b.code, 0, `${kind} round ${round}: second build exit ${b.code} ${b.signal}`);
        assert.ok(resolves(), `${kind} round ${round}: the published entry resolves to a payload`);
        assert.ok(!fs.existsSync(lockdir), `${kind} round ${round}: no lock left behind`);
      }
    }

    // A lock held by a live process (this test) survives two builds that want it.
    fs.rmSync(lockdir, { recursive: true, force: true });
    fs.rmSync(path.join(ctx.cache, key), { force: true });
    fs.mkdirSync(lockdir);
    fs.writeFileSync(path.join(lockdir, 'owner'), `${process.pid} token\n`);
    const shortEnv = { ...env, TWINDESK_NETWORK_LOCK_WAIT: '3' };
    const waiting = [spawnBuild(shortEnv), spawnBuild(shortEnv)];
    const waited = await Promise.all(waiting.map((child) => new Promise((resolve) => child.on('exit', (code) => resolve({ child, code })))));
    for (const { child, code } of waited) {
      assert.notEqual(code, 0);
      assert.match(child.text, /Another build holds/);
    }
    assert.equal(fs.readFileSync(path.join(lockdir, 'owner'), 'utf8'), `${process.pid} token\n`, 'the live lock is untouched');
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
});

test('a signal while waiting for the lock leaves the other publisher\'s lock', { skip: process.platform !== 'darwin', timeout: 300000 }, async () => {
  const ctx = checkout();
  try {
    let r = run(ctx);
    assert.equal(r.status, 0, r.text);
    const key = path.basename(cachedLink(ctx));
    const lockdir = path.join(ctx.cache, `.lock.${key}`);
    fs.mkdirSync(lockdir); // another publisher holds it
    fs.rmSync(path.join(ctx.cache, key)); // this build has to publish, so it has to wait
    const child = spawn('bash', [path.join(ctx.root, 'network', 'build.sh'), 'mac', 'arm64', ctx.out], {
      env: { PATH: `${ctx.bin}${path.delimiter}${process.env.PATH}`, HOME: ctx.tmp, TWINDESK_NETWORK_CACHE: ctx.cache },
      stdio: 'ignore',
    });
    const exited = new Promise((resolve) => child.on('exit', resolve));
    await new Promise((resolve) => setTimeout(resolve, 1500)); // it is in the wait loop by now
    child.kill('SIGTERM');
    await exited;
    assert.ok(fs.existsSync(lockdir), 'the waiting process did not remove the lock it never owned');
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
});
