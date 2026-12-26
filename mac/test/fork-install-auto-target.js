// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The automatic phone target fix, run against the live installer
// (mac/fork-install.sh) with stub tools. Does not build, sign, or install.
//
//   node mac/test/fork-install-auto-target.js
//
// For evidence only, FORK_INSTALL_SCRIPT may point at another copy of the
// script; the fixture never applies a patch.

'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const macDir = path.join(__dirname, '..');
const scriptUnderTest = process.env.FORK_INSTALL_SCRIPT
  ? path.resolve(process.env.FORK_INSTALL_SCRIPT)
  : path.join(macDir, 'fork-install.sh');
const bash = '/bin/bash';
const pinnedTeam = '5H4D7574Z4';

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

function installs(calls) {
  return called(calls, 'adb').filter((line) => line.split('\t').includes('install'));
}

function makeStubs(bin, stubDir) {
  const log = path.join(stubDir, 'calls.log');
  const header = `#!/bin/bash
printf '%s\\t%s' "$(date +%s)" "$(basename "$0")" >> ${shellQuote(log)}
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
  printf 'TeamIdentifier=%s\\n' "\${STUB_CODESIGN_TEAM:-5H4D7574Z4}"
fi
exit 0
`, 0o755);

  // adb: devices comes from the stub dir; getprop honours a per-serial qemu file
  // and can be made to fail; install is recorded by the header and succeeds.
  write(path.join(bin, 'adb'), `${header}
if [ "$1" = "devices" ]; then
  if [ -f ${shellQuote(path.join(stubDir, 'devices-fail'))} ]; then echo 'adb: no server' >&2; exit 1; fi
  cat ${shellQuote(path.join(stubDir, 'devices'))}
  exit 0
fi
if [ "$1" = "-s" ] && [ "$3" = "shell" ] && [ "$4" = "getprop" ]; then
  serial=$(printf '%s' "$2" | tr ':' '_')
  if [ -f "$STUB_DIR/qemu-fail-$serial" ]; then exit 1; fi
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
mainbin=$(cat "$STUB_DIR/main-bin")
if [ -s "$STUB_DIR/launched" ]; then printf ' %s %s\\n' "$(cat "$STUB_DIR/launched")" "$mainbin"; fi
exit 0
`, 0o755);

  write(path.join(bin, 'pgrep'), `${header}echo 'pgrep stub should not be used' >&2; exit 99\n`, 0o755);
  write(path.join(stubDir, 'devices'), 'List of devices attached\n');
  return log;
}

function makeCheckout() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fork-install-auto-target-'));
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
  write(script, fs.readFileSync(scriptUnderTest), 0o755);
  const applications = path.join(root, 'Applications');
  fs.mkdirSync(applications);
  const mainBin = path.join(applications, 'TwinDesk Fork.app/Contents/MacOS/TwinDesk');
  write(path.join(stubDir, 'main-bin'), mainBin);
  return { tmp, root, bin, stubDir, calls, applications, script };
}

function run(ctx, args, extra) {
  const options = {
    env: {
      PATH: `${ctx.bin}${path.delimiter}/usr/bin${path.delimiter}/bin`,
      HOME: path.join(ctx.tmp, 'home'),
      TMPDIR: os.tmpdir(),
      STUB_ROOT: ctx.root,
      STUB_DIR: ctx.stubDir,
      FORK_INSTALL_APPLICATIONS: ctx.applications,
      FORK_INSTALL_APP_LOG: path.join(ctx.tmp, 'home/Library/Logs/AlexfoxtmTwinDesk/TwinDesk.log'),
      FORK_INSTALL_POLL_INTERVAL: '1',
      FORK_INSTALL_POST_WAIT: '0',
      FORK_INSTALL_ADB: path.join(ctx.bin, 'adb'),
      AAPT: path.join(ctx.bin, 'aapt'),
      FORK_INSTALL_LOG_DIR: path.join(ctx.root, 'mac/dist'),
      STUB_CODESIGN_TEAM: pinnedTeam,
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

function placeBuiltApp(ctx) {
  const app = path.join(ctx.root, 'mac/dist/TwinDesk Fork.app');
  write(path.join(app, 'Contents/MacOS/TwinDesk'), 'x');
  write(path.join(app, 'Contents/Info.plist'),
    'CFBundleIdentifier=io.github.alexfoxtm.twindesk\nCFBundleShortVersionString=3.2.1\nCFBundleVersion=74\n');
  write(path.join(app, 'Contents/Resources/app/mac/vendor/twindesk-android-full.apk'), 'commit-apk\n');
}

function commitApk(ctx) {
  write(path.join(ctx.root, 'android/dist/twindesk-full-3.2.1-aaaaaaaa-full.apk'), 'commit-apk\n');
}

async function withCheckout(fn) {
  const ctx = makeCheckout();
  try {
    await fn(ctx);
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
}

async function main() {
  const cases = [];
  const check = (name, fn) => cases.push({ name, fn });

  // No --device: the automatic target must refuse before any Mac copy, open or install.

  // 1. adb is missing.
  check('auto target, adb missing', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    fs.rmSync(path.join(ctx.bin, 'adb'));
    const result = await run(ctx, ['--skip-android', '--skip-mac'], { FORK_INSTALL_ADB: '' });
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /adb not found; the automatic phone target cannot be checked/);
    const calls = callsOf(ctx.calls);
    assert.equal(called(calls, 'ditto').length, 0, calls.join('\n'));
    assert.equal(called(calls, 'open').length, 0, calls.join('\n'));
    assert.equal(installs(calls).length, 0, calls.join('\n'));
  });

  // 2. One device, but getprop gives an empty answer.
  check('auto target, empty answer', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    write(path.join(ctx.stubDir, 'devices'), 'List of devices attached\n192.0.2.7:5555\tdevice\n');
    write(path.join(ctx.stubDir, 'qemu-192.0.2.7_5555'), '');
    const result = await run(ctx, ['--skip-android', '--skip-mac']);
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /could not tell whether 192\.0\.2\.7:5555 is an emulator \(ro\.kernel\.qemu=''\)/);
    const calls = callsOf(ctx.calls);
    assert.equal(called(calls, 'ditto').length, 0, calls.join('\n'));
    assert.equal(called(calls, 'open').length, 0, calls.join('\n'));
    assert.equal(installs(calls).length, 0, calls.join('\n'));
  });

  // 3. One device, but getprop gives an explicit unknown answer.
  check('auto target, unknown answer', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    write(path.join(ctx.stubDir, 'devices'), 'List of devices attached\n192.0.2.7:5555\tdevice\n');
    write(path.join(ctx.stubDir, 'qemu-192.0.2.7_5555'), 'unknown\n');
    const result = await run(ctx, ['--skip-android', '--skip-mac']);
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /could not tell whether 192\.0\.2\.7:5555 is an emulator \(ro\.kernel\.qemu='unknown'\)/);
    const calls = callsOf(ctx.calls);
    assert.equal(called(calls, 'ditto').length, 0, calls.join('\n'));
    assert.equal(called(calls, 'open').length, 0, calls.join('\n'));
    assert.equal(installs(calls).length, 0, calls.join('\n'));
  });

  // 4. The only attached device is an emulator-* serial.
  check('auto target, emulator-* serial', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    write(path.join(ctx.stubDir, 'devices'), 'List of devices attached\nemulator-5554\tdevice\n');
    const result = await run(ctx, ['--skip-android', '--skip-mac']);
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /only an emulator is attached/);
    const calls = callsOf(ctx.calls);
    assert.equal(called(calls, 'ditto').length, 0, calls.join('\n'));
    assert.equal(called(calls, 'open').length, 0, calls.join('\n'));
    assert.equal(installs(calls).length, 0, calls.join('\n'));
  });

  // 5. A TCP serial that answers ro.kernel.qemu=1 is an emulator.
  check('auto target, TCP emulator serial', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    write(path.join(ctx.stubDir, 'devices'), 'List of devices attached\n127.0.0.1:5555\tdevice\n');
    write(path.join(ctx.stubDir, 'qemu-127.0.0.1_5555'), '1\n');
    const result = await run(ctx, ['--skip-android', '--skip-mac']);
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /127\.0\.0\.1:5555 is an emulator/);
    const calls = callsOf(ctx.calls);
    assert.equal(called(calls, 'ditto').length, 0, calls.join('\n'));
    assert.equal(called(calls, 'open').length, 0, calls.join('\n'));
    assert.equal(installs(calls).length, 0, calls.join('\n'));
  });

  // 6. Two attached devices: the automatic path cannot choose.
  check('auto target, two devices', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    write(path.join(ctx.stubDir, 'devices'),
      'List of devices attached\n192.0.2.7:5555\tdevice\n192.0.2.8:5555\tdevice\n');
    const result = await run(ctx, ['--skip-android', '--skip-mac']);
    assert.notEqual(result.status, 0, 'expected a refusal');
    assert.match(result.stderr, /more than one device is attached; pass --device/);
    const calls = callsOf(ctx.calls);
    assert.equal(called(calls, 'ditto').length, 0, calls.join('\n'));
    assert.equal(called(calls, 'open').length, 0, calls.join('\n'));
    assert.equal(installs(calls).length, 0, calls.join('\n'));
  });

  // 7. Exactly one physical device: the copy and the install happen once.
  check('auto target, one physical device', async (ctx) => {
    commitApk(ctx);
    placeBuiltApp(ctx);
    write(path.join(ctx.stubDir, 'devices'), 'List of devices attached\n192.0.2.7:5555\tdevice\n');
    const result = await run(ctx, ['--skip-android', '--skip-mac']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const calls = callsOf(ctx.calls);
    assert.equal(called(calls, 'ditto').length, 1, calls.join('\n'));
    const install = installs(calls);
    assert.equal(install.length, 1, calls.join('\n'));
    assert.deepEqual(install[0].split('\t').slice(2, 5), ['-s', '192.0.2.7:5555', 'install']);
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
  console.log('fork-install auto target: ok');
}

main();
