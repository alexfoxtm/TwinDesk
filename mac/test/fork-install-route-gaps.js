// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The installer gaps, live in mac/fork-install.sh, run against a copy of that
// script with stub tools. Does not build, sign, or install.
//
//   node mac/test/fork-install-route-gaps.js
//
// The gaps are live, so this fixture never applies a patch. A gap that regresses
// makes its test below fail.
'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const macDir = path.join(__dirname, '..');
const baseScript = path.join(macDir, 'fork-install.sh');
const bash = '/bin/bash';

function write(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (mode) fs.chmodSync(file, mode);
}

function shellQuote(text) {
  return `'${String(text).replace(/'/g, `'\\''`)}'`;
}

function callsOf(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
}

function called(calls, name) {
  return calls.filter((line) => line.split('\t')[1] === name);
}

function makeStubs(bin, stubDir) {
  const log = path.join(stubDir, 'calls.log');
  const header = `#!/bin/bash
printf '%s\\t%s' "$STUB_NOW" "\${0##*/}" >> ${shellQuote(log)}
for arg in "$@"; do printf '\\t%s' "$arg" >> ${shellQuote(log)}; done
printf '\\n' >> ${shellQuote(log)}
`;
  write(path.join(bin, 'git'), `${header}
if [ "$1" = "-C" ]; then shift 2; fi
if [ "$1" = "rev-parse" ] && [ "$2" = "--is-inside-work-tree" ]; then printf 'true\\n'; exit 0; fi
if [ "$1" = "status" ]; then exit 0; fi
if [ "$1" = "rev-parse" ] && [ "$2" = "--short" ]; then printf 'aaaaaaaa\\n'; exit 0; fi
if [ "$1" = "rev-parse" ]; then printf 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\\n'; exit 0; fi
if [ "$1" = "log" ]; then printf 'test commit\\n'; exit 0; fi
printf 'git stub: %s\\n' "$*" >&2
exit 1
`, 0o755);

  write(path.join(bin, 'osascript'), `${header}exit 0\n`, 0o755);

  write(path.join(bin, 'ditto'), `${header}
if [ "$#" -lt 2 ]; then echo 'ditto: need src and dest' >&2; exit 1; fi
mkdir -p "$2"
cp -R "$1"/. "$2"/
`, 0o755);

  // plutil -extract KEY raw FILE, the way the script reads Info.plist.
  write(path.join(bin, 'plutil'), `#!/bin/bash
[ "$1" = -extract ] && [ "$3" = raw ] || exit 1
if grep -q "^$2=" "$4"; then sed -n "s/^$2=//p" "$4"; else exit 1; fi
`, 0o755);

  write(path.join(bin, 'aapt'), `${header}
[ "$1" = dump ] && [ "$2" = badging ] && [ -f "$3" ] || exit 1
printf "package: name='%s' versionCode='%s' versionName='%s'\\n" \\
  "\${STUB_APK_PACKAGE:-io.github.alexfoxtm.twindesk.android}" \\
  "\${STUB_APK_VERSION_CODE:-100074}" \\
  "\${STUB_APK_VERSION_NAME:-3.2.1}"
`, 0o755);

  write(path.join(bin, 'open'), `${header}
printf '6262\\n' > "$STUB_DIR/launched"
if [ -f "$STUB_DIR/delete-apk-after-open" ]; then rm -f "$STUB_ROOT"/android/dist/*-full.apk; fi
`, 0o755);

  // --verify is a plain success. --display prints what codesign -dvv prints.
  write(path.join(bin, 'codesign'), `${header}
display=0
for arg in "$@"; do
  case "$arg" in
    --display|-d) display=1 ;;
  esac
done
if [ "$display" = 1 ]; then
  printf 'Identifier=%s\\n' "\${STUB_CODESIGN_ID:-io.github.alexfoxtm.twindesk}"
  if [ -n "\${STUB_CODESIGN_ADHOC:-}" ]; then
    printf 'Signature=adhoc\\nTeamIdentifier=not set\\n'
  elif [ -n "\${STUB_CODESIGN_NO_TEAM:-}" ]; then
    printf 'TeamIdentifier=not set\\n'
  else
    printf 'Authority=Apple Development: Test (5H4D7574Z4)\\nTeamIdentifier=%s\\n' "\${STUB_CODESIGN_TEAM:-5H4D7574Z4}"
  fi
fi
exit 0
`, 0o755);

  write(path.join(bin, 'adb'), `${header}
if [ "$1" = "devices" ]; then
  if [ -f ${shellQuote(path.join(stubDir, 'devices-fail'))} ]; then echo 'adb: no server' >&2; exit 1; fi
  cat ${shellQuote(path.join(stubDir, 'devices'))}
  exit 0
fi
if [ "$1" = "-s" ] && [ "$3" = "shell" ] && [ "$4" = "getprop" ]; then
  serial=$(printf '%s' "$2" | tr ':' '_')
  if [ -f "$STUB_DIR/qemu-$serial" ]; then cat "$STUB_DIR/qemu-$serial"; else printf '0\\n'; fi
  exit 0
fi
if [ "$1" = "-s" ] && [ "$3" = "install" ]; then exit 0; fi
if [ "$1" = "-s" ] && [ "$3" = "shell" ]; then exit 1; fi
if [ "$1" = "-s" ] && [ "$3" = "logcat" ]; then exit 0; fi
exit 0
`, 0o755);

  // ps -axo pid=,command=. Real lines: space-padded pid, one space, the command.
  write(path.join(bin, 'ps'), `${header}
mode=none
if [ -f "$STUB_DIR/ps.mode" ]; then mode=$(cat "$STUB_DIR/ps.mode"); fi
mainbin=$(cat "$STUB_DIR/main-bin")
if [ "$mode" = "before-move-aside" ]; then
  if [ -d "$STUB_ROOT/mac/dist/previous-before-aaaaaaaa/installed" ]; then printf ' 7777 %s\\n' "$mainbin"; fi
  exit 0
fi
if [ -s "$STUB_DIR/launched" ]; then printf ' %s %s\\n' "$(cat "$STUB_DIR/launched")" "$mainbin"; fi
exit 0
`, 0o755);

  write(path.join(bin, 'pgrep'), `${header}echo 'pgrep stub should not be used' >&2; exit 99\n`, 0o755);
  write(path.join(stubDir, 'devices'), 'List of devices attached\n');
  return log;
}

function makeCheckout() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fork-install-gaps-'));
  const root = path.join(tmp, 'checkout');
  const bin = path.join(tmp, 'bin');
  const stubDir = path.join(tmp, 'stub');
  fs.mkdirSync(bin);
  fs.mkdirSync(stubDir);
  const calls = makeStubs(bin, stubDir);
  write(path.join(root, 'mac/build-app.sh'), [
    "FORK_APP='dist/TwinDesk Fork.app'",
    'APK_DEST=vendor/twindesk-android-full.apk',
    'FULL_APK=$(ls "$ROOT"/android/dist/*-full.apk 2>/dev/null | sort | tail -1)',
    '--executable-name=TwinDesk \\',
    '--app-bundle-id=io.github.alexfoxtm.twindesk --helper-bundle-id=io.github.alexfoxtm.twindesk.helper \\',
    '',
  ].join('\n'));
  write(path.join(root, 'android/app/build.gradle.kts'), [
    '        applicationId = "io.github.alexfoxtm.twindesk.android"',
    '        versionName = "3.2.1"',
    '',
  ].join('\n'));
  write(path.join(root, 'mac/phone-bridge.js'), "const APP_ID = 'io.github.alexfoxtm.twindesk.android';\n");
  write(path.join(root, 'mac/main.js'), "app.setAppLogsPath(path.join(require('os').homedir(), 'Library', 'Logs', 'AlexfoxtmTwinDesk'));\n");
  write(path.join(root, 'mac/package.json'), '{ "version": "3.2.1" }\n');
  write(path.join(root, 'ios/ForkBuild.xcconfig'), 'CURRENT_PROJECT_VERSION = 74\n');
  write(path.join(root, 'mac/scripts/fork-build.sh'), fs.readFileSync(path.join(macDir, 'scripts', 'fork-build.sh')));
  write(path.join(root, 'mac/scripts/apk-badging.sh'), fs.readFileSync(path.join(macDir, 'scripts', 'apk-badging.sh')));
  write(path.join(root, 'shared/applog.js'), "const file = (i) => path.join(folder, i ? `TwinDesk.${i}.log` : 'TwinDesk.log');\n");
  const script = path.join(root, 'mac/fork-install.sh');
  write(script, fs.readFileSync(baseScript), 0o755);
  const applications = path.join(root, 'Applications');
  fs.mkdirSync(applications);
  const mainBin = path.join(applications, 'TwinDesk Fork.app/Contents/MacOS/TwinDesk');
  write(path.join(stubDir, 'main-bin'), mainBin);
  return { tmp, root, bin, stubDir, calls, applications, mainBin, script };
}

function run(ctx, args, extra) {
  const options = {
    env: {
      PATH: `${ctx.bin}${path.delimiter}/usr/bin${path.delimiter}/bin`,
      HOME: path.join(ctx.tmp, 'home'),
      TMPDIR: os.tmpdir(),
      // No polling here. Stamp the fixture calls with the run's start time.
      STUB_NOW: String(Math.floor(Date.now() / 1000)),
      STUB_ROOT: ctx.root,
      STUB_DIR: ctx.stubDir,
      FORK_INSTALL_APPLICATIONS: ctx.applications,
      FORK_INSTALL_APP_LOG: path.join(ctx.tmp, 'home/Library/Logs/AlexfoxtmTwinDesk/TwinDesk.log'),
      FORK_INSTALL_POLL_INTERVAL: '1',
      FORK_INSTALL_POST_WAIT: '0',
      FORK_INSTALL_ADB: path.join(ctx.bin, 'adb'),
      AAPT: path.join(ctx.bin, 'aapt'),
      FORK_INSTALL_LOG_DIR: path.join(ctx.root, 'mac/dist'),
      ...extra,
    },
    encoding: 'utf8',
  };
  return new Promise((resolve, reject) => {
    execFile(bash, [ctx.script, ...args], options, (error, stdout, stderr) => {
      if (error && !Number.isInteger(error.code)) return reject(error);
      resolve({ status: error ? error.code : 0, stdout, stderr });
    });
  });
}

function placeBuiltApp(ctx, { bundleId = 'io.github.alexfoxtm.twindesk', build = '74', apkBytes = 'commit-apk\n' } = {}) {
  const app = path.join(ctx.root, 'mac/dist/TwinDesk Fork.app');
  write(path.join(app, 'Contents/MacOS/TwinDesk'), 'x');
  write(path.join(app, 'Contents/Info.plist'),
    `CFBundleIdentifier=${bundleId}\nCFBundleShortVersionString=3.2.1\nCFBundleVersion=${build}\n`);
  write(path.join(app, 'Contents/Resources/app/mac/vendor/twindesk-android-full.apk'), apkBytes);
}

function placeInstalled(ctx) {
  const app = path.join(ctx.applications, 'TwinDesk Fork.app');
  write(path.join(app, 'MARKER'), 'installed');
  write(path.join(app, 'Contents/Info.plist'), 'CFBundleIdentifier=io.github.alexfoxtm.twindesk\nCFBundleVersion=73\n');
}

function commitApk(ctx, bytes) {
  write(path.join(ctx.root, 'android/dist/twindesk-full-3.2.1-aaaaaaaa-full.apk'), bytes || 'commit-apk\n');
}

async function withCheckout(fn) {
  const ctx = makeCheckout();
  try {
    await fn(ctx);
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
}

function installs(calls) {
  return called(calls, 'adb').filter((line) => line.split('\t').includes('install'));
}

async function main() {
  const cases = [];
  const check = (name, fn) => cases.push({ name, fn });

  // 1. An APK of another app with matching versionCode/versionName is refused.
  check('wrong-id APK', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    const result = await run(ctx, ['--skip-android', '--skip-mac'], { STUB_APK_PACKAGE: 'com.example.other' });
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /APK package 'com\.example\.other' is not 'io\.github\.alexfoxtm\.twindesk\.android'/);
    const calls = callsOf(ctx.calls);
    assert.equal(called(calls, 'ditto').length, 0, calls.join('\n'));
    assert.equal(called(calls, 'osascript').length, 0, calls.join('\n'));
    assert.equal(installs(calls).length, 0, calls.join('\n'));
  });

  // 2. The Mac app must carry this bundle id, a real signature, and the expected team.
  check('wrong-id Mac app', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx, { bundleId: 'com.example.other' });
    const result = await run(ctx, ['--skip-android', '--skip-mac']);
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /Mac bundle identifier 'com\.example\.other' is not 'io\.github\.alexfoxtm\.twindesk'/);
    assert.equal(called(callsOf(ctx.calls), 'ditto').length, 0);
  });

  check('other-team Mac app', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    const result = await run(ctx, ['--skip-android', '--skip-mac'], { STUB_CODESIGN_TEAM: 'OTHERTEAM1' });
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /signed by team OTHERTEAM1, not 5H4D7574Z4/);
    assert.equal(called(callsOf(ctx.calls), 'ditto').length, 0);
  });

  check('wrong-id Mac signature', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    const result = await run(ctx, ['--skip-android', '--skip-mac'], { STUB_CODESIGN_ID: 'com.example.other' });
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /signature identifier 'com\.example\.other' is not 'io\.github\.alexfoxtm\.twindesk'/);
    assert.equal(called(callsOf(ctx.calls), 'ditto').length, 0);
  });

  check('Mac app without a signing team', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    const result = await run(ctx, ['--skip-android', '--skip-mac'], { STUB_CODESIGN_NO_TEAM: '1' });
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /no signing team/);
    assert.equal(called(callsOf(ctx.calls), 'ditto').length, 0);
  });

  check('ad-hoc Mac app', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    const result = await run(ctx, ['--skip-android', '--skip-mac'], { STUB_CODESIGN_ADHOC: '1' });
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /ad-hoc signed/);
    assert.equal(called(callsOf(ctx.calls), 'ditto').length, 0);
  });

  // 3. A TCP serial that is an emulator is refused before any copy or install.
  check('TCP emulator serial', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    write(path.join(ctx.stubDir, 'devices'), 'List of devices attached\n127.0.0.1:5555\tdevice\n');
    write(path.join(ctx.stubDir, 'qemu-127.0.0.1_5555'), '1\n');
    const result = await run(ctx, ['--skip-android', '--skip-mac']);
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /127\.0\.0\.1:5555 is an emulator; attach one physical device or pass --device/);
    const calls = callsOf(ctx.calls);
    assert.equal(called(calls, 'ditto').length, 0, calls.join('\n'));
    assert.equal(called(calls, 'open').length, 0, calls.join('\n'));
    assert.equal(installs(calls).length, 0, calls.join('\n'));
  });

  // A real phone over TCP (ro.kernel.qemu empty) is still installed on.
  check('TCP physical serial', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    write(path.join(ctx.stubDir, 'devices'), 'List of devices attached\n192.0.2.7:5555\tdevice\n');
    const result = await run(ctx, ['--skip-android', '--skip-mac']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const install = installs(callsOf(ctx.calls));
    assert.equal(install.length, 1, callsOf(ctx.calls).join('\n'));
    assert.deepEqual(install[0].split('\t').slice(2, 5), ['-s', '192.0.2.7:5555', 'install']);
  });

  // 4. The move is not announced before the main-process check and the mv.
  check('move line order', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    placeInstalled(ctx);
    write(path.join(ctx.stubDir, 'ps.mode'), 'before-move-aside');
    const result = await run(ctx, ['--skip-android', '--skip-mac']);
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /main process is running \(pid 7777\)/);
    assert.doesNotMatch(result.stdout, /moving installed app|moved installed app/);
  });

  // 5. The phone step does not claim the Mac was unchanged after it changed.
  check('phone step, adb missing', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    fs.rmSync(path.join(ctx.bin, 'adb'));
    const result = await run(ctx, ['--skip-android', '--skip-mac', '--device', '192.0.2.1:5555'], { FORK_INSTALL_ADB: '' });
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.doesNotMatch(result.stdout, /Mac install was not changed/);
    const calls = callsOf(ctx.calls);
    if (/adb not found; --device/.test(fs.readFileSync(baseScript, 'utf8'))) {
      // The device answer is checked before anything happens.
      assert.match(result.stdout + result.stderr, /adb not found; --device 192\.0\.2\.1:5555 cannot be checked or installed/);
      assert.equal(called(calls, 'ditto').length, 0, 'nothing was installed');
      assert.equal(called(calls, 'open').length, 0, 'nothing was opened');
    } else {
      assert.match(result.stdout, /phone: install failed \(adb not found\)\. The Mac app was already installed\./);
      assert.equal(called(calls, 'ditto').length, 1, calls.join('\n'));
      assert.equal(called(calls, 'open').length, 1, calls.join('\n'));
    }
  });

  // The APK disappears after the Mac install: same claim, no apk branch.
  check('phone step, apk missing', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    write(path.join(ctx.stubDir, 'delete-apk-after-open'), '1');
    const result = await run(ctx, ['--skip-android', '--skip-mac', '--device', '192.0.2.1:5555']);
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.doesNotMatch(result.stdout, /Mac install was not changed/);
    assert.match(result.stdout, /phone: install failed \(no apk to install\)\. The Mac app was already installed\./);
    const calls = callsOf(ctx.calls);
    assert.equal(called(calls, 'ditto').length, 1, calls.join('\n'));
    assert.equal(called(calls, 'open').length, 1, calls.join('\n'));
  });

  // Each case owns its entire checkout, including the stub tools and call log.
  const failures = [];
  for (let i = 0; i < cases.length; i += 4) {
    await Promise.all(cases.slice(i, i + 4).map(async ({ name, fn }) => {
      try { await withCheckout(fn); }
      catch (error) { failures.push(`${name}: ${error.message.split('\n')[0]}`); }
    }));
  }
  if (failures.length) {
    console.error(`${failures.length} failed:\n${failures.join('\n')}`);
    process.exitCode = 1;
    return;
  }
  console.log('fork-install route gaps: ok');
}

main();
