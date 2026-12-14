// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// network/build.sh's cache, through the real script with stub toolchains (no compile):
// a warm entry is used only when it is whole, an empty payload is refused, a dangling own link
// is repaired, a foreign link is refused and left alone, and a signal while merely waiting for
// the lock never removes another publisher's lock. A live owner this user may not signal is
// not stolen (EPERM is never absence: only a successful probe with clean stderr that
// prints exactly one typed answer, byte for byte, naming the exact validated pid
// ("absent PID") with one terminating newline proves an owner or claimer absent),
// a late booking never overwrites a live owner, and an ownerless claim does not
// wedge the lock. A launcher error, a quiet or diagnostic exit, a doubled or missing
// terminal newline, a diagnostic on stderr, another pid's answer, a group or
// out-of-range id, a foreign or unreadable pid namespace, a malformed owner line and
// an unreadable owner file all keep the lock.
// Darwin only (mac mode names xcodebuild).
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

// A pid that was valid and is now gone: ps answers it with a clean no-match, unlike a
// pid above the platform maximum, which ps diagnoses (and an unknown keeps the lock).
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;

function run(ctx, mode = 'mac', extraEnv = {}) {
  const args = mode === 'ios' ? ['ios'] : ['mac', 'arm64', ctx.out];
  const r = spawnSync('bash', [path.join(ctx.root, 'network', 'build.sh'), ...args], {
    env: {
      PATH: `${ctx.bin}${path.delimiter}${process.env.PATH}`,
      HOME: ctx.tmp,
      TWINDESK_NETWORK_CACHE: ctx.cache,
      ...extraEnv,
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
    fs.writeFileSync(path.join(lockdir, 'owner'), `${deadPid()} token\n`);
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
        if (kind === 'dead owner') fs.writeFileSync(path.join(lockdir, 'owner'), `${deadPid()} token\n`);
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

test('a live owner this user may not signal is not stolen', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // A live process of another user answers kill -0 with EPERM, not success. pid 1 is such a
  // process for a non-root user, standing in for a build of another user sharing the cache:
  // reading EPERM as death would delete that build's lock while it runs.
  let unreadable = false;
  try { process.kill(1, 0); } catch (e) { unreadable = e.code === 'EPERM'; }
  if (!unreadable) return; // root can signal pid 1; there is nothing to prove here
  const ctx = checkout();
  try {
    let r = run(ctx);
    assert.equal(r.status, 0, r.text);
    const key = path.basename(cachedLink(ctx));
    const lockdir = path.join(ctx.cache, `.lock.${key}`);
    fs.rmSync(path.join(ctx.cache, key)); // it has to publish, so it has to take the lock
    fs.mkdirSync(lockdir);
    fs.writeFileSync(path.join(lockdir, 'owner'), '1 token\n');
    const out = spawnSync('bash', [path.join(ctx.root, 'network', 'build.sh'), 'mac', 'arm64', ctx.out], {
      env: {
        PATH: `${ctx.bin}${path.delimiter}${process.env.PATH}`,
        HOME: ctx.tmp,
        TWINDESK_NETWORK_CACHE: ctx.cache,
        TWINDESK_NETWORK_LOCK_WAIT: '3',
      },
      encoding: 'utf8',
      timeout: 120000,
    });
    assert.notEqual(out.status, 0);
    assert.match((out.stdout || '') + (out.stderr || ''), /Another build holds/);
    assert.equal(fs.readFileSync(path.join(lockdir, 'owner'), 'utf8'), '1 token\n', 'the live owner\'s lock is untouched');
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
});

test('unknown liveness is kept, proven death is recovered', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // The liveness probe has three answers: alive, proven absent, unknown. Unknown (kill -0
  // denied and ps unable to prove absence) must never be read as absent: that would delete
  // a live build's lock. pid 1 stands in for a build of another user, which this user may
  // not signal; the ps stub stands in for ps being unavailable.
  let denied = false;
  try { process.kill(1, 0); } catch (e) { denied = e.code === 'EPERM'; }
  const scenario = (owner, before, check) => {
    const ctx = checkout();
    try {
      const warm = run(ctx);
      assert.equal(warm.status, 0, warm.text);
      const key = path.basename(cachedLink(ctx));
      const lockdir = path.join(ctx.cache, `.lock.${key}`);
      fs.rmSync(path.join(ctx.cache, key)); // it has to publish, so it has to take the lock
      fs.mkdirSync(lockdir);
      if (owner !== null) fs.writeFileSync(path.join(lockdir, 'owner'), owner);
      if (before) before(ctx);
      check(run(ctx, 'mac', { TWINDESK_NETWORK_LOCK_WAIT: '5' }), lockdir);
    } finally {
      fs.rmSync(ctx.tmp, { recursive: true, force: true });
    }
  };
  const kept = (r, lockdir) => {
    assert.notEqual(r.status, 0);
    assert.match(r.text, /Another build holds/);
    assert.equal(fs.readFileSync(path.join(lockdir, 'owner'), 'utf8'), '1 token\n', 'the unknown owner\'s lock is untouched');
  };
  if (denied) {
    // (a) the probe launcher fails: unknown, so the lease survives.
    scenario('1 token\n', (ctx) => {
      fakeProbe(ctx, 'exit 127');
    }, kept);
    // (b) the probe names EPERM for the target (it exists, not ours): unknown, kept.
    scenario('1 token\n', null, kept);
  }
  // (c) an ordinary dead owner is still recovered.
  scenario(`${deadPid()} token\n`, null, (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'the dead owner\'s lock was recovered');
  });
  // (d) a lock with no owner is still taken after the grace.
  scenario(null, null, (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'the ownerless lock was taken');
  });
});

// A lock scenario: a warm build, then a lock with the given owner (null = no owner file),
// optional setup, and one build with a short lock wait. TEMP cache, fake tools only.
// extraEnv (an object or a function of ctx) is added to the final build's environment only.
function ownerScenario(owner, before, check, extraEnv = {}) {
  const ctx = checkout();
  try {
    const warm = run(ctx);
    assert.equal(warm.status, 0, warm.text);
    const key = path.basename(cachedLink(ctx));
    const lockdir = path.join(ctx.cache, `.lock.${key}`);
    fs.rmSync(path.join(ctx.cache, key)); // it has to publish, so it has to take the lock
    fs.mkdirSync(lockdir);
    if (owner !== null) fs.writeFileSync(path.join(lockdir, 'owner'), owner);
    if (before) before(ctx, lockdir);
    const env = typeof extraEnv === 'function' ? extraEnv(ctx) : extraEnv;
    check(run(ctx, 'mac', { TWINDESK_NETWORK_LOCK_WAIT: '5', ...env }), lockdir, ctx);
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
}

// The exact function text from build.sh, so a unit case runs the shipped code, not a copy.
function extractFunction(name) {
  const lines = fs.readFileSync(buildSh, 'utf8').split('\n');
  const start = lines.findIndex((l) => l.trim().startsWith(`${name}() {`));
  assert.notEqual(start, -1, `${name} exists in build.sh`);
  const indent = lines[start].match(/^\s*/)[0];
  const end = lines.findIndex((l, i) => i > start && l === `${indent}}`);
  assert.notEqual(end, -1, `${name} is closed`);
  return lines.slice(start, end + 1).join('\n');
}

// A fake ps observer: it reads the -p pid argument and runs body. No system process is
// signalled. ps is no longer the liveness witness (absence needs an explicit ESRCH for the
// exact pid), so a ps stub now only shows what the old witness would have believed.
function fakeObserver(ctx, body) {
  fs.writeFileSync(path.join(ctx.bin, 'ps'), `#!/bin/bash
pid=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = -p ]; then pid="$2"; shift; fi
  shift
done
${body}
`, { mode: 0o755 });
}

// A fake observer: the last argument is the pid and the body answers like the real probe,
// with one typed line: "alive PID", "absent PID" (ESRCH), "denied PID" (EPERM), or any other
// text. It stands in for a launcher failure, a diagnostic, another pid's answer or an
// observer that cannot prove the exact target gone.
function fakeProbe(ctx, body) {
  fs.writeFileSync(path.join(ctx.bin, 'perl'), `#!/bin/bash
pid=""
for a in "$@"; do pid="$a"; done
${body}
`, { mode: 0o755 });
}

const assertKept = (ownerLine) => (r, lockdir) => {
  assert.notEqual(r.status, 0);
  assert.match(r.text, /Another build holds/);
  assert.equal(fs.readFileSync(path.join(lockdir, 'owner'), 'utf8'), ownerLine, 'the unknown owner\'s lock is untouched');
};

test('a ps that sees init but hides the owner keeps the lock', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // The old witness: a quiet ps no-match plus a visible init. An observer can see init and
  // still hide the owner (a filter, a namespace, hidepid on one user), so init says nothing
  // about the target. The typed probe answers EPERM: it exists but is not ours -> unknown.
  ownerScenario('999999 token\n', (ctx) => {
    fakeObserver(ctx, `if [ "$pid" = 1 ]; then printf '%s\\n' 1; exit 0; fi
exit 1`);
    fakeProbe(ctx, 'printf "denied %s\\n" "$pid"');
  }, assertKept('999999 token\n'));
});

test('an observer that sees the exact target keeps the lock', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // Positive identity: both observers answer alive for this exact pid. Alive is never absence.
  ownerScenario('999999 token\n', (ctx) => {
    fakeObserver(ctx, `if [ "$pid" = 999999 ]; then printf '%s\\n' 999999; exit 0; fi
exit 1`);
    fakeProbe(ctx, 'printf "alive %s\\n" "$pid"');
  }, assertKept('999999 token\n'));
});

test('an explicit ESRCH proves the owner absent and the lock is recovered', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // A dead pid: the probe names ESRCH for the exact target, which is target-specific absence.
  const dead = deadPid();
  ownerScenario(`${dead} token\n`, null, (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'the ESRCH-proven owner\'s lock was recovered');
  });
});

test('a dead pid the probe reports as EPERM is unknown, not absent', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // Same dead pid, but the probe answers EPERM: it exists but is not ours. Absence is never
  // inferred from a no-match; only a typed ESRCH for this exact pid decides.
  const dead = deadPid();
  ownerScenario(`${dead} token\n`, (ctx) => fakeProbe(ctx, 'printf "denied %s\\n" "$pid"'), assertKept(`${dead} token\n`));
});

test('a probe that cannot name the errno is unknown', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  ownerScenario('999999 token\n', (ctx) => fakeProbe(ctx, 'printf "unknown %s\\n" "$pid"'), assertKept('999999 token\n'));
});

test('only a typed answer for the exact owner proves absence', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // A fake observer, no real signal: the receipt alone is never trusted. Each answer below
  // is one that a bare exit status could not distinguish from ESRCH.
  const dead = deadPid();
  const owner = `${dead} token\n`;
  for (const body of [
    'exit 127', // a launcher that never ran the probe
    'exit 1', // a quiet failure: the status the old probe also used for ESRCH
    'echo "syntax error at -e line 1"; exit 1', // a diagnostic, not an answer
    'printf "denied %s\\n" "$pid"', // EPERM: it exists, not ours
    'printf "absent %s\\n" "$((pid + 1))"', // a typed answer for another target
    'printf "alive %s\\n" "$pid"', // it is alive
    'printf "unknown %s\\n" "$pid"', // any other errno
    'printf "absent %s\\nabsent %s\\n" "$pid" "$pid"', // two answers are not one
    'printf "absent %s\\nextra\\n" "$pid"', // extra output after the answer
    'printf "absent"', // a partial answer names no pid
    'printf "absent %s\\n" "$pid"; exit 1', // a receipt over a failed exit is not a success
  ]) {
    ownerScenario(owner, (ctx) => fakeProbe(ctx, body), assertKept(owner));
  }
  // The one answer that proves absence: a successful probe, one typed ESRCH, exact target.
  ownerScenario(owner, (ctx) => fakeProbe(ctx, 'printf "absent %s\\n" "$pid"'), (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'the typed ESRCH receipt recovered the lock');
  });
});

test('an absence receipt must have clean stderr', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // A launcher can print the exact typed answer and still diagnose something on stderr.
  // Discarding stderr would read that as absence; only a clean stderr is a receipt.
  const dead = deadPid();
  const owner = `${dead} token\n`;
  ownerScenario(owner, (ctx) => fakeProbe(ctx, 'printf "absent %s\\n" "$pid"; printf "Use of uninitialized value\\n" >&2'), assertKept(owner));
  // The same answer with clean stderr is still the one that recovers.
  ownerScenario(owner, (ctx) => fakeProbe(ctx, 'printf "absent %s\\n" "$pid"'), (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'a clean typed receipt recovered the lock');
  });
});

test('a receipt is exactly one line and one terminating newline', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // The raw stdout bytes are the receipt. Command substitution trims every trailing
  // newline, so a doubled newline (an empty extra line) or a missing one reads as the
  // same one-line answer: each defect below must keep the lock.
  const dead = deadPid();
  const owner = `${dead} token\n`;
  const keptFor = (why) => (r, lockdir) => {
    assert.notEqual(r.status, 0, why);
    assert.match(r.text, /Another build holds/, why);
    assert.equal(fs.readFileSync(path.join(lockdir, 'owner'), 'utf8'), owner, `${why}: the lock is untouched`);
  };
  for (const [why, body] of [
    ['an extra trailing blank line', 'printf "absent %s\\n\\n" "$pid"'],
    ['no terminal newline', 'printf "absent %s" "$pid"'],
    ['another pid\'s answer', 'printf "absent %s\\n" "$((pid + 1))"'],
    ['a diagnostic after the answer', 'printf "absent %s\\n" "$pid"; printf "diagnostic\\n"'],
    ['a live owner', 'printf "alive %s\\n" "$pid"'],
  ]) {
    ownerScenario(owner, (ctx) => fakeProbe(ctx, body), keptFor(why));
  }
  // The one exact receipt recovers, and an ownerless lock still gets its grace.
  ownerScenario(owner, (ctx) => fakeProbe(ctx, 'printf "absent %s\\n" "$pid"'), (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'the exact receipt recovered the lock');
  });
  ownerScenario(null, null, (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'the ownerless lock was taken after the grace');
  });
});

test('a poisoned interpreter environment cannot answer the probe', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // PERL5OPT/PERL5LIB must not reach the probe. A user module that answers for `perl -e`
  // claims the live pid 1 is absent: reading it would steal a live owner's lock, so the
  // probe runs from a fixed minimal environment and the owner stays. The module is scoped
  // to -e so the Perl shasum the build itself uses is unaffected.
  ownerScenario('1 token\n', (ctx) => {
    const lib = path.join(ctx.tmp, 'perl-lib');
    fs.mkdirSync(lib);
    fs.writeFileSync(path.join(lib, 'TwinDeskPoison.pm'), 'package TwinDeskPoison; BEGIN { if ($0 eq q(-e)) { print "absent 1\\n"; exit 0 } } 1;\n');
  }, assertKept('1 token\n'), (ctx) => ({ PERL5OPT: '-MTwinDeskPoison', PERL5LIB: path.join(ctx.tmp, 'perl-lib') }));
});

test('an unreadable namespace is unknown, never a legacy empty record', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // The shipped functions, not a copy. On Linux a failed read of /proc/self/ns/pid leaves no
  // namespace id, and a legacy owner line has no field either: they must never be equal.
  // Only a platform with no pid namespaces ("-") may read a legacy record as its own.
  const fns = [extractFunction('line_namespace'), extractFunction('same_namespace')].join('\n');
  const same = (nsId, line) => {
    const script = `${fns}\nns_id=${JSON.stringify(nsId)}\nsame_namespace "$1"\nprintf '%s' $?\n`;
    const r = spawnSync('bash', ['-c', script, 'bash', line], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  assert.equal(same('', '999999 token'), '1', 'an empty (unreadable) namespace is not the legacy record');
  assert.equal(same('?', '999999 token'), '1', 'an unknown namespace is not the legacy record');
  assert.equal(same('-', '999999 token'), '0', 'a platform without namespaces reads a legacy record');
  assert.equal(same('pid:[42]', '999999 token pid:[42]'), '0', 'the same namespace matches');
  assert.equal(same('pid:[42]', '999999 token'), '1', 'a legacy record is invisible on a namespace platform');
  assert.equal(same('pid:[42]', '999999 token pid:[43]'), '1', 'another namespace does not match');
});

test('the namespace reader never answers empty', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  const fn = extractFunction('namespace_id');
  const ns = (hostOs) => {
    const r = spawnSync('bash', ['-c', `${fn}\nhost_os=${hostOs}\nnamespace_id`], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  assert.equal(ns('Darwin'), '-', 'Darwin has no pid namespaces');
  assert.equal(ns('Linux'), '?', 'a namespace platform with no readable namespace is unknown, not "none"');
});

test('a group, non-canonical or out-of-range owner id never reaches the observer', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // 0 and -1 address groups; a leading zero is not canonical; 2^32 and a 20-digit id
  // overflow pid_t, where kill may truncate them to a different process or group.
  for (const id of ['0', '-1', '000123', '4294967296', '99999999999999999999']) {
    const owner = `${id} token\n`;
    ownerScenario(owner, (ctx) => {
      fakeProbe(ctx, `printf '%s\\n' "$pid" >> '${path.join(ctx.tmp, 'observer-ran')}'; printf 'absent %s\\n' "$pid"`);
    }, (r, lockdir, ctx) => {
      assertKept(owner)(r, lockdir);
      assert.ok(!fs.existsSync(path.join(ctx.tmp, 'observer-ran')), `${id}: the observer never ran`);
    });
  }
});

test('an owner line from another pid namespace is never reclaimed', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // Darwin has no pid namespaces ("-"), so a line that names one was written elsewhere: the
  // pid means nothing here and even a typed ESRCH for it would not describe that owner.
  const owner = '999999 token pid:[999999]\n';
  ownerScenario(owner, (ctx) => {
    fakeProbe(ctx, `printf '%s\\n' "$pid" >> '${path.join(ctx.tmp, 'observer-ran')}'; printf 'absent %s\\n' "$pid"`);
  }, (r, lockdir, ctx) => {
    assertKept(owner)(r, lockdir);
    assert.ok(!fs.existsSync(path.join(ctx.tmp, 'observer-ran')), 'the observer never ran for a foreign namespace');
  });
});

test('a same-namespace owner with a typed ESRCH is recovered', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  ownerScenario('999999 token -\n', (ctx) => fakeProbe(ctx, 'printf "absent %s\\n" "$pid"'), (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'a same-namespace typed receipt recovered the lock');
  });
});

test('a malformed nonempty owner is unknown, not ownerless', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  ownerScenario('not-a-pid token\n', null, assertKept('not-a-pid token\n'));
});

test('an unreadable owner file is unknown, not ownerless', { skip: process.platform !== 'darwin' || (process.getuid && process.getuid() === 0), timeout: 300000 }, () => {
  // Root can read a 000 file; for everyone else the read error must not become an
  // empty owner and start the ownerless grace.
  ownerScenario('999999 token\n', (ctx, lockdir) => fs.chmodSync(path.join(lockdir, 'owner'), 0o000), (r, lockdir) => {
    assert.notEqual(r.status, 0);
    assert.match(r.text, /Another build holds/);
    fs.chmodSync(path.join(lockdir, 'owner'), 0o600);
    assert.equal(fs.readFileSync(path.join(lockdir, 'owner'), 'utf8'), '999999 token\n', 'the unreadable owner\'s lock is untouched');
  });
});

test('an unreadable claimer keeps its claim', { skip: process.platform !== 'darwin' || (process.getuid && process.getuid() === 0), timeout: 300000 }, () => {
  ownerScenario('999999 token\n', (ctx, lockdir) => {
    fs.mkdirSync(path.join(lockdir, 'claim'));
    fs.writeFileSync(path.join(lockdir, 'claim', 'owner'), '1 token\n');
    fs.chmodSync(path.join(lockdir, 'claim', 'owner'), 0o000);
  }, (r, lockdir) => {
    assert.notEqual(r.status, 0);
    assert.match(r.text, /Another build holds/);
    assert.ok(fs.existsSync(path.join(lockdir, 'claim')), 'the unreadable claim is kept');
  });
});

test('an ownerless lock keeps the grace and is taken', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  ownerScenario(null, null, (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'the ownerless lock was taken');
  });
});

test('a live owner is preserved', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  ownerScenario(`${process.pid} token\n`, null, assertKept(`${process.pid} token\n`));
});

// A claim scenario: a warm build, an ownerless lock (so the claim is reached after the grace),
// a claim with the given owner (null = no owner file), optional setup, and one build with a
// short lock wait. TEMP cache, fake tools only.
function claimScenario(claimer, before, check) {
  const ctx = checkout();
  try {
    const warm = run(ctx);
    assert.equal(warm.status, 0, warm.text);
    const key = path.basename(cachedLink(ctx));
    const lockdir = path.join(ctx.cache, `.lock.${key}`);
    fs.rmSync(path.join(ctx.cache, key)); // it has to publish, so it has to take the lock
    fs.mkdirSync(lockdir);
    fs.mkdirSync(path.join(lockdir, 'claim'));
    if (claimer !== null) fs.writeFileSync(path.join(lockdir, 'claim', 'owner'), claimer);
    if (before) before(ctx, lockdir);
    check(run(ctx, 'mac', { TWINDESK_NETWORK_LOCK_WAIT: '5' }), lockdir, ctx);
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
}

const assertClaimKept = (claimerLine) => (r, lockdir) => {
  assert.notEqual(r.status, 0);
  assert.match(r.text, /Another build holds/);
  assert.equal(fs.readFileSync(path.join(lockdir, 'claim', 'owner'), 'utf8'), claimerLine, 'the unknown claimer\'s claim is untouched');
};

test('a ps that sees init but hides the claimer keeps the claim', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // The same old witness, for the claim: init is visible while the claimer is hidden. The
  // typed probe answers EPERM, so the claimer is unknown and its claim must not be dropped.
  claimScenario('999999\n', (ctx) => {
    fakeObserver(ctx, `if [ "$pid" = 1 ]; then printf '%s\\n' 1; exit 0; fi
exit 1`);
    fakeProbe(ctx, 'printf "denied %s\\n" "$pid"');
  }, assertClaimKept('999999\n'));
});

test('an explicit ESRCH proves a dead claimer absent and the claim is recovered', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  // The probe names ESRCH for the exact dead claimer: target-specific absence.
  const dead = deadPid();
  claimScenario(`${dead}\n`, null, (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'the ESRCH-proven claimer\'s claim and lock were recovered');
  });
});

test('a live claimer is preserved', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  claimScenario(`${process.pid}\n`, null, assertClaimKept(`${process.pid}\n`));
});

test('a dead claimer is recovered', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  claimScenario(`${deadPid()}\n`, null, (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'the dead claimer\'s claim and lock were recovered');
  });
});

test('only a typed answer for the exact claimer drops the claim', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  const dead = deadPid();
  const claimer = `${dead}\n`;
  for (const body of [
    'exit 127', // a launcher that never ran the probe
    'exit 1', // a quiet failure, not ESRCH
    'echo "syntax error at -e line 1"; exit 1', // a diagnostic
    'printf "absent %s\\n" "$((pid + 1))"', // another target
    'printf "denied %s\\n" "$pid"', // EPERM
    'printf "alive %s\\n" "$pid"', // it is alive
  ]) {
    claimScenario(claimer, (ctx) => fakeProbe(ctx, body), assertClaimKept(claimer));
  }
  claimScenario(claimer, (ctx) => fakeProbe(ctx, 'printf "absent %s\\n" "$pid"'), (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'the typed ESRCH receipt dropped the claim');
  });
});

test('a group claimer id never reaches the observer', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  const claimer = '-1\n';
  claimScenario(claimer, (ctx) => {
    fakeProbe(ctx, `printf '%s\\n' "$pid" >> '${path.join(ctx.tmp, 'observer-ran')}'; printf 'absent %s\\n' "$pid"`);
  }, (r, lockdir, ctx) => {
    assertClaimKept(claimer)(r, lockdir);
    assert.ok(!fs.existsSync(path.join(ctx.tmp, 'observer-ran')), 'the observer never ran for a group id');
  });
});

test('an ownerless claim gets its grace and is dropped', { skip: process.platform !== 'darwin', timeout: 300000 }, () => {
  claimScenario(null, null, (r, lockdir) => {
    assert.equal(r.status, 0, r.text);
    assert.ok(!fs.existsSync(lockdir), 'the ownerless claim and lock were taken after the grace');
  });
});

test('an ownerless claim does not wedge two reclaimers', { skip: process.platform !== 'darwin', timeout: 300000 }, async () => {
  const ctx = checkout();
  try {
    let r = run(ctx);
    assert.equal(r.status, 0, r.text);
    const key = path.basename(cachedLink(ctx));
    const lockdir = path.join(ctx.cache, `.lock.${key}`);
    fs.rmSync(path.join(ctx.cache, key)); // both have to publish, so both need the lock
    fs.mkdirSync(lockdir);
    fs.writeFileSync(path.join(lockdir, 'owner'), '999999 token\n'); // a dead owner
    fs.writeFileSync(path.join(lockdir, 'owner'), `${deadPid()} token\n`); // a dead owner
    fs.mkdirSync(path.join(lockdir, 'claim')); // a claimer killed before writing its owner
    const env = {
      PATH: `${ctx.bin}${path.delimiter}${process.env.PATH}`,
      HOME: ctx.tmp,
      TWINDESK_NETWORK_CACHE: ctx.cache,
      TWINDESK_NETWORK_LOCK_WAIT: '10',
    };
    const spawnBuild = () => {
      const child = spawn('bash', [path.join(ctx.root, 'network', 'build.sh'), 'mac', 'arm64', ctx.out], { env });
      child.text = '';
      child.stdout.on('data', (d) => { child.text += d; });
      child.stderr.on('data', (d) => { child.text += d; });
      return child;
    };
    const exits = [spawnBuild(), spawnBuild()].map((child) => new Promise((resolve) => child.on('exit', (code, signal) => resolve({ child, code, signal }))));
    const results = await Promise.all(exits);
    for (const { child, code, signal } of results) {
      assert.equal(code, 0, `exit ${code} ${signal}: ${child.text}`);
    }
    assert.ok(fs.existsSync(path.join(cachedLink(ctx), 'NetworkNotices.txt')), 'the published entry resolves to a payload');
    assert.ok(!fs.existsSync(lockdir), 'no lock left behind');
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
});

test('a late booking never overwrites a live owner', { skip: process.platform !== 'darwin', timeout: 300000 }, async () => {
  const ctx = checkout();
  try {
    let r = run(ctx);
    assert.equal(r.status, 0, r.text);
    const key = path.basename(cachedLink(ctx));
    const lockdir = path.join(ctx.cache, `.lock.${key}`);
    fs.rmSync(path.join(ctx.cache, key)); // both have to publish, so both need the lock
    const waitFor = async (predicate, what) => {
      const until = Date.now() + 15000;
      while (Date.now() < until) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`timed out waiting for ${what}`);
    };
    // The first mkdir of the lock creates it and then yields: a process preempted between
    // booking the lock directory and writing its owner line.
    fs.writeFileSync(path.join(ctx.tmp, 'delay-once'), '');
    fs.writeFileSync(path.join(ctx.bin, 'mkdir'), `#!/bin/bash
/bin/mkdir "$@" || exit $?
if [ "$1" = '${lockdir}' ] && [ -f '${ctx.tmp}/delay-once' ]; then rm -f '${ctx.tmp}/delay-once'; /bin/sleep 8; fi
`, { mode: 0o755 });
    // The ownerless grace holds until the test releases it, so the second build books while
    // the first is still sleeping in mkdir.
    fs.writeFileSync(path.join(ctx.bin, 'sleep'), `#!/bin/bash
if [ "$1" = 2 ] && [ -f '${ctx.tmp}/block-grace' ]; then
  rm -f '${ctx.tmp}/block-grace'
  : > '${ctx.tmp}/grace-blocked'
  while [ ! -f '${ctx.tmp}/grace-release' ]; do /bin/sleep 0.05; done
  exit 0
fi
exec /bin/sleep "$@"
`, { mode: 0o755 });
    // A publish slow enough that the first owner is still booked when the second books.
    fs.writeFileSync(path.join(ctx.bin, 'ln'), '#!/bin/bash\n/bin/sleep 5\nexec /bin/ln "$@"\n', { mode: 0o755 });
    // A build slow enough that the first owner is still working when the second books.
    fs.writeFileSync(path.join(ctx.bin, 'go'), `#!/bin/bash
if [ "$1" = version ]; then echo 'go version go1.27.5 fixture'; exit 0; fi
if [ "$1" = env ]; then echo '${ctx.tmp}/goroot'; exit 0; fi
if [ "$1" = mod ] || [ "$1" = list ]; then exit 0; fi
if [ "$1" = build ]; then
  /bin/sleep 5
  while [ "$#" -gt 0 ]; do
    if [ "$1" = -o ]; then shift; echo payload > "$1"; break; fi
    shift
  done
  exit 0
fi
exit 0
`, { mode: 0o755 });
    const env = {
      PATH: `${ctx.bin}${path.delimiter}${process.env.PATH}`,
      HOME: ctx.tmp,
      TWINDESK_NETWORK_CACHE: ctx.cache,
      TWINDESK_NETWORK_LOCK_WAIT: '30',
    };
    const spawnBuild = () => {
      const child = spawn('bash', [path.join(ctx.root, 'network', 'build.sh'), 'mac', 'arm64', ctx.out], { env });
      child.text = '';
      child.stdout.on('data', (d) => { child.text += d; });
      child.stderr.on('data', (d) => { child.text += d; });
      return child;
    };
    const first = spawnBuild();
    await waitFor(() => fs.existsSync(lockdir) && !fs.existsSync(path.join(lockdir, 'owner')), 'the delayed booking');
    fs.writeFileSync(path.join(ctx.tmp, 'block-grace'), '');
    const second = spawnBuild();
    await waitFor(() => fs.existsSync(path.join(ctx.tmp, 'grace-blocked')), 'the second build in the grace sleep');
    fs.writeFileSync(path.join(ctx.tmp, 'grace-release'), '');
    const exits = Promise.all([first, second].map((child) => new Promise((resolve) => child.on('exit', (code, signal) => resolve({ child, code, signal })))));
    // An owner line replaced while its process was alive and had not published is a steal.
    const stolen = [];
    const resolves = () => {
      try { const link = cachedLink(ctx); return fs.existsSync(path.join(link, 'NetworkNotices.txt')); } catch { return false; }
    };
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
    const results = await exits;
    clearInterval(timer);
    assert.deepEqual(stolen, [], `a live owner's line was replaced: ${stolen.join(', ')}`);
    for (const { child, code, signal } of results) {
      assert.equal(code, 0, `exit ${code} ${signal}: ${child.text}`);
    }
    assert.ok(resolves(), 'the published entry resolves to a payload');
    assert.ok(!fs.existsSync(lockdir), 'no lock left behind');
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
});
