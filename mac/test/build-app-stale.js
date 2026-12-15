// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/build-app.sh against a disposable checkout and stub tools: an app, a stage and helper
// outputs left by an earlier build must not be packaged. Does not compile, sign, or install.
'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoBuild = path.join(__dirname, '..', 'build-app.sh');
const repoForkBuild = path.join(__dirname, '..', 'scripts', 'fork-build.sh');
const repoSigner = path.join(__dirname, '..', '..', 'ios-signer', 'build.sh');
const repoControl = path.join(__dirname, '..', '..', 'ios-control', 'build.sh');
const bash = '/bin/bash';
const arch = 'arm64';

function write(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (mode) fs.chmodSync(file, mode);
}

function makeCheckout() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'build-app-stale-'));
  const root = path.join(tmp, 'checkout');
  const bin = path.join(tmp, 'bin');
  const mac = path.join(root, 'mac');
  fs.mkdirSync(bin);
  fs.mkdirSync(mac, { recursive: true });

  fs.copyFileSync(repoBuild, path.join(mac, 'build-app.sh'));
  fs.chmodSync(path.join(mac, 'build-app.sh'), 0o755);
  write(path.join(mac, 'scripts/fork-build.sh'), fs.readFileSync(repoForkBuild), 0o755);
  // build-app.sh checks the Node pin first; this run's node is the fixture's pin.
  write(path.join(root, '.node-version'), `${process.versions.node}\n`);
  write(path.join(mac, 'scripts/check-node-version.sh'),
    fs.readFileSync(path.join(__dirname, '..', 'scripts', 'check-node-version.sh')), 0o755);
  write(path.join(mac, 'scripts/stamp-main-uuid.js'),
    fs.readFileSync(path.join(__dirname, '..', 'scripts', 'stamp-main-uuid.js')), 0o755);
  write(path.join(mac, 'scripts/check-keychain-profile.js'),
    fs.readFileSync(path.join(__dirname, '..', 'scripts', 'check-keychain-profile.js')), 0o755);
  write(path.join(mac, 'scripts/check-signatures.js'),
    fs.readFileSync(path.join(__dirname, '..', 'scripts', 'check-signatures.js')), 0o755);
  write(path.join(root, 'ios/ForkBuild.xcconfig'), 'CURRENT_PROJECT_VERSION = 168\n');
  write(path.join(mac, 'package.json'), JSON.stringify({
    name: 'macshare-mac', productName: 'TwinDesk', version: '3.3.4',
    description: 'fixture', license: 'GPL-3.0', main: 'main.js', private: true,
    dependencies: { ws: '^8.23.0' },
  }, null, 2));
  write(path.join(mac, 'node_modules/electron/package.json'), '{"version":"44.10.1"}\n');
  write(path.join(mac, 'node_modules/ws/index.js'), 'module.exports = {};\n');
  write(path.join(mac, 'entitlements.plist'), '<?xml version="1.0"?><plist version="1.0"><dict/></plist>\n');
  write(path.join(root, 'LICENSE'), 'GPL-3.0\n');
  write(path.join(root, 'THIRD_PARTY_NOTICES'), 'notices\n');
  write(path.join(root, 'shared/icon/teindesk-dark.icns'), 'icon\n');
  for (const rel of ['shared/app.js', 'shared/app.css', 'shared/page.html', 'shared/lang/en.json',
    'shared/web/webwire.js', 'shared/web/index.html', 'shared/localsend/localsend.js',
    'web/index.html', 'web/viewer.js', 'android/app/src/main/assets/web/index.html']) {
    write(path.join(root, rel), 'fixture\n');
  }
  for (const name of ['zh-Hans', 'zh-Hant', 'ru', 'tr', 'pt-BR', 'de', 'es', 'he']) {
    write(path.join(mac, `locales/${name}.lproj/Localizable.strings`), '"" = "";\n');
  }
  // fetch-adb.sh is stubbed: the pinned binary would be a real, differently signed Mach-O, and
  // this fixture is about packaging. A text adb stands in for it.
  write(path.join(mac, 'scripts/fetch-adb.sh'), '#!/bin/sh\nexit 0\n', 0o755);
  write(path.join(mac, 'vendor/adb/adb'), '#!/bin/bash\nexit 0\n', 0o755);

  // Every native/mobile helper the staging step copies, as plain files, except twindesk-keychain:
  // a real Mach-O, so the signing loop treats it as the executable it is in a real build.
  write(path.join(root, 'mac-helper/build.sh'), `#!/bin/bash
set -e
cd "$(dirname "$0")"
mkdir -p .build/release .build/embedded-network
for f in macshare-helper macshare-helper-multi macshare-dockstub macshare-calls macshare-iosusb \\
  libtwindesk-nowplaying.dylib twindesk-gmessages twindesk-gmessages-transport twindesk-network \\
  twindesk-vcam twindesk-camera macshare-share; do
  printf 'helper %s\\n' "$f" > ".build/release/$f"
done
cp /usr/bin/true .build/release/twindesk-keychain
# CODESIGN_MIXED: a second, real identity on the helper, so the identity sweep has something
# to refuse. Ad-hoc is a different identity from the Apple-signed main executable.
if [ "\${CODESIGN_MIXED:-}" = 1 ]; then /usr/bin/codesign --force --sign - .build/release/twindesk-keychain; fi
printf 'network\\n' > .build/embedded-network/twindesk-network
printf 'notices\\n' > .build/embedded-network/TwinDeskNetworkNotices.txt
`, 0o755);
  write(path.join(root, 'mac/gmessages/build.sh'), '#!/bin/bash\nexit 0\n', 0o755);
  write(path.join(root, 'network/build.sh'), `#!/bin/bash
set -e
mkdir -p "$3"
printf 'network\\n' > "$3/twindesk-network"
printf 'notices\\n' > "$3/TwinDeskNetworkNotices.txt"
`, 0o755);
  // The real optional helper builds: without cargo they succeed without producing anything.
  write(path.join(root, 'ios-signer/build.sh'), fs.readFileSync(repoSigner), 0o755);
  write(path.join(root, 'ios-control/build.sh'), fs.readFileSync(repoControl), 0o755);
  write(path.join(root, `ios-signer/bin/${arch}/twindesk-ios-signer`), 'OLD-SIGNER\n');
  write(path.join(root, `ios-control/bin/${arch}/twindesk-ios-control`), 'OLD-CONTROL\n');

  write(path.join(bin, 'go'), `#!/bin/bash
if [ "$1" = mod ] && [ "$2" = vendor ] && [ "$3" = -o ]; then
  mkdir -p "$4"
  printf 'fixture\\n' > "$4/modules.txt"
  exit 0
fi
echo "go stub: $*" >&2
exit 1
`, 0o755);
  write(path.join(bin, 'codesign'), `#!/bin/bash
if [ "$1" = -dr ]; then
  echo 'designated => identifier "io.github.alexfoxtm.twindesk" and anchor apple generic' >&2
  exit 0
fi
{
  printf 'codesign'
  for arg in "$@"; do printf ' %s' "$arg"; done
  printf '\\n'
} >> "$CODESIGN_LOG"
# Keep the entitlements each signed target got, named by the target's basename, so the test
# can read them after the build's work directory is gone.
target="\${!#}"
prev=""
for arg in "$@"; do
  if [ "$prev" = --entitlements ]; then
    mkdir -p "$CODESIGN_ENT_DIR"
    cp "$arg" "$CODESIGN_ENT_DIR/$(basename "$target")"
  fi
  prev="$arg"
done
exit 0
`, 0o755);
  // The packager's observable output: the stage as Contents/Resources/app, a real Mach-O main
  // executable (stamp-main-uuid.js runs on it), Electron's locales and an Info.plist.
  write(path.join(mac, 'node_modules/.bin/electron-packager'), `#!/bin/bash
set -e
src=$1
name=$2
shift 2
arch=""
out=""
for arg in "$@"; do
  case "$arg" in
    --arch=*) arch="\${arg#--arch=}" ;;
    --out=*) out="\${arg#--out=}" ;;
  esac
done
[ -n "$arch" ] && [ -n "$out" ] || { echo 'packager stub: no arch or out' >&2; exit 1; }
app="$out/$name-darwin-$arch/$name.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/app"
cp -R "$src"/. "$app/Contents/Resources/app/"
cp /usr/bin/true "$app/Contents/MacOS/TwinDesk"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>io.github.alexfoxtm.twindesk</string>
<key>CFBundleExecutable</key><string>TwinDesk</string>
<key>CFBundleDisplayName</key><string>TwinDesk</string>
<key>CFBundleName</key><string>TwinDesk</string>
<key>CFBundleShortVersionString</key><string>3.3.4</string>
<key>CFBundleVersion</key><string>168</string>
</dict></plist>
PLIST
res="$app/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources"
for l in Base en ru tr pt_BR zh_CN zh_TW de es he fr; do
  mkdir -p "$res/$l.lproj"
  printf 'locale\\n' > "$res/$l.lproj/locale.pak"
done
`, 0o755);

  // Leftovers from an earlier build in every place the question names.
  write(path.join(mac, 'dist/stage/mac/STALE-STAGE'), 'stage\n');
  write(path.join(mac, 'dist/TwinDesk.app/STALE-APP'), 'app\n');
  write(path.join(mac, 'dist/previous-before-deadbeef/TwinDesk Fork.app/STALE-PREVIOUS'), 'previous\n');
  return { tmp, root, bin, mac };
}

// security cms -D imports the profile's signer certificate into the default keychain, so the
// build's fake HOME gets a throwaway one: the real login keychain is never touched. A keychain
// named login.keychain-db under $HOME/Library/Keychains is the one security finds by default.
function fixtureHome(ctx) {
  const home = path.join(ctx.tmp, 'home');
  const db = path.join(home, 'Library', 'Keychains', 'login.keychain-db');
  if (!fs.existsSync(db)) {
    fs.mkdirSync(path.dirname(db), { recursive: true });
    spawnSync('/usr/bin/security', ['create-keychain', '-p', '', db],
      { env: { ...process.env, HOME: home } });
  }
  return home;
}

function run(ctx, env = {}) {
  return spawnSync(bash, [path.join(ctx.mac, 'build-app.sh'), arch], {
    env: {
      PATH: `${ctx.bin}${path.delimiter}${path.dirname(process.execPath)}${path.delimiter}/usr/bin${path.delimiter}/bin`,
      HOME: fixtureHome(ctx),
      TMPDIR: os.tmpdir(),
      CODESIGN_LOG: path.join(ctx.tmp, 'codesign.log'),
      CODESIGN_ENT_DIR: path.join(ctx.tmp, 'entitlements'),
      ...env,
    },
    encoding: 'utf8',
  });
}

// A synthetic provisioning profile: the Entitlements dict a real profile carries. A macOS
// profile spells the application identifier with the com.apple. prefix (TN3125), the same key
// the helper's entitlements use. profileFile() wraps it in a real CMS envelope.
// teamId: undefined writes the team, null omits the key, a number is an <integer>, and a
// string is written as-is (an empty one is the empty-team shape).
function profilePlist(team, group = `${team}.io.github.alexfoxtm.twindesk`,
  appId = `${team}.io.github.alexfoxtm.twindesk.keychain`, teamId = team) {
  const entries = [
    `<key>com.apple.application-identifier</key><string>${appId}</string>`,
    `<key>keychain-access-groups</key><array><string>${group}</string></array>`,
  ];
  if (teamId !== null) {
    entries.push(`<key>com.apple.developer.team-identifier</key>${
      typeof teamId === 'number' ? `<integer>${teamId}</integer>` : `<string>${teamId}</string>`}`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Entitlements</key><dict>
    ${entries.join('\n    ')}
  </dict>
</dict></plist>
`;
}

// The granting values in the wrong place: an empty Entitlements dictionary followed by an
// unrelated one, or a dictionary nested inside Entitlements. A text search accepts both; the
// structural check must refuse them, or the build signs a helper macOS kills at launch.
function misplacedGrantProfile(team, nested) {
  const grant = `    <key>com.apple.application-identifier</key><string>${team}.io.github.alexfoxtm.twindesk.keychain</string>
    <key>keychain-access-groups</key><array><string>${team}.io.github.alexfoxtm.twindesk</string></array>`;
  // The team identifier is correctly placed inside Entitlements, so the refusal stays about the
  // misplaced app id and group, not about the team gate.
  const teamEntry = `<key>com.apple.developer.team-identifier</key><string>${team}</string>`;
  const body = nested
    ? `  <key>Entitlements</key><dict>
    ${teamEntry}
    <key>Unrelated</key><dict>
${grant}
    </dict>
  </dict>`
    : `  <key>Entitlements</key><dict>${teamEntry}</dict>
  <key>Unrelated</key><dict>
${grant}
  </dict>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${body}
</dict></plist>
`;
}

function signLines(ctx) {
  return fs.readFileSync(path.join(ctx.tmp, 'codesign.log'), 'utf8').trim().split('\n');
}

// The plist as Apple ships it: a CMS envelope signed by an ephemeral self-signed certificate,
// which security cms -D unwraps without any Apple key. One key and certificate per checkout.
function profileFile(ctx, plist) {
  const dir = path.join(ctx.mac, 'profiles');
  fs.mkdirSync(dir, { recursive: true });
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  if (!fs.existsSync(key)) {
    const made = spawnSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=TwinDesk build fixture'],
    { stdio: 'ignore' });
    assert.equal(made.status, 0, 'the fixture signing certificate was made');
  }
  const input = path.join(dir, 'profile.plist');
  const out = path.join(dir, `profile-${Date.now()}-${Math.random().toString(16).slice(2)}.provisionprofile`);
  fs.writeFileSync(input, plist);
  const signed = spawnSync('/usr/bin/openssl', ['cms', '-sign', '-nodetach', '-outform', 'DER',
    '-in', input, '-signer', cert, '-inkey', key, '-out', out], { stdio: 'ignore' });
  assert.equal(signed.status, 0, 'the fixture profile was signed');
  return out;
}

// No MAC_KEYCHAIN_PROFILE: the helper keeps the app's ordinary entitlements (no keychain group)
// and stays a plain executable. A keychain group without a profile that authorizes it is what
// gets the process killed at launch, so it must never be signed on the team alone.
function expectFallback(ctx, env) {
  const result = run(ctx, env);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const app = path.join(ctx.mac, 'dist/TwinDesk Fork.app');
  const helperSign = signLines(ctx).find((line) => line.includes('twindesk-keychain'));
  assert.ok(helperSign, 'the keychain helper was signed');
  assert.doesNotMatch(helperSign, /keychain\.entitlements/);
  assert.match(helperSign, /--entitlements \S*entitlements\.plist/);
  const helperEnt = fs.readFileSync(path.join(ctx.tmp, 'entitlements', 'twindesk-keychain'), 'utf8');
  assert.doesNotMatch(helperEnt, /keychain-access-groups/);
  assert.equal(fs.existsSync(path.join(app,
    'Contents/Resources/app/mac-helper/.build/release/twindesk-keychain.app')), false,
  'the helper is app-like only when a profile authorizes its keychain group');
}

// MAC_KEYCHAIN_PROFILE: the profile is verified, the helper ships app-like with it embedded, and
// the bundle is signed with the keychain group.
function expectAuthorized(ctx, env) {
  const result = run(ctx, env);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const release = path.join(ctx.mac, 'dist/TwinDesk Fork.app',
    'Contents/Resources/app/mac-helper/.build/release');
  const bundle = path.join(release, 'twindesk-keychain.app');
  assert.equal(fs.existsSync(path.join(release, 'twindesk-keychain')), false,
    'the bare helper moved into the app-like bundle');
  assert.equal(fs.readFileSync(path.join(bundle, 'Contents/embedded.provisionprofile'), 'utf8'),
    fs.readFileSync(env.MAC_KEYCHAIN_PROFILE, 'utf8'), 'the profile travels with the helper');
  assert.match(fs.readFileSync(path.join(bundle, 'Contents/Info.plist'), 'utf8'),
    /<key>CFBundleIdentifier<\/key><string>io\.github\.alexfoxtm\.twindesk\.keychain<\/string>/);
  const bundleSign = signLines(ctx).find((line) => line.includes('twindesk-keychain.app'));
  assert.ok(bundleSign, 'the helper bundle was signed');
  assert.match(bundleSign, /--entitlements \S+keychain\.entitlements/);
  const helperEnt = fs.readFileSync(path.join(ctx.tmp, 'entitlements', 'twindesk-keychain.app'), 'utf8');
  assert.match(helperEnt, /<key>keychain-access-groups<\/key>/);
  assert.match(helperEnt, /<string>FIXTURE123\.io\.github\.alexfoxtm\.twindesk<\/string>/);
  assert.match(helperEnt, /<key>com\.apple\.application-identifier<\/key><string>FIXTURE123\.io\.github\.alexfoxtm\.twindesk\.keychain<\/string>/);
}

// MAC_KEYCHAIN_PROFILE that does not grant the group: the build refuses before signing, instead
// of producing a helper macOS would kill at launch.
function expectRefused(ctx, env) {
  const result = run(ctx, env);
  assert.notEqual(result.status, 0, 'the build accepted an unauthorized profile');
  assert.match(result.stderr, /MAC_KEYCHAIN_PROFILE/);
  assert.equal(fs.existsSync(path.join(ctx.tmp, 'codesign.log')), false, 'nothing was signed');
}

function withCheckout(check) {
  const ctx = makeCheckout();
  try {
    check(ctx);
  } finally {
    fs.rmSync(ctx.tmp, { recursive: true, force: true });
  }
}

function main() {
  // 1. Team set, no profile: fallback signing. This is the round-3 regression: the team alone
  // used to turn the restricted entitlement on, and macOS killed the helper at launch.
  withCheckout((ctx) => expectFallback(ctx, {
    MAC_IDENTITY: 'Fixture Identity', MAC_TEAM_ID: 'FIXTURE123',
  }));
  // 2. Neither team nor profile: the same fallback, no new behavior.
  withCheckout((ctx) => expectFallback(ctx, { MAC_IDENTITY: 'Fixture Identity' }));
  // 3. Profile present: the group is authorized, embedded, and signed.
  withCheckout((ctx) => {
    const profile = profileFile(ctx, profilePlist('FIXTURE123'));
    expectAuthorized(ctx, {
      MAC_IDENTITY: 'Fixture Identity', MAC_TEAM_ID: 'FIXTURE123', MAC_KEYCHAIN_PROFILE: profile,
    });
  });
  // 4. A profile that does not grant the group: refused, never signed with it.
  withCheckout((ctx) => {
    const profile = profileFile(ctx, profilePlist('FIXTURE123', 'FIXTURE123.io.github.alexfoxtm.twindesk.other'));
    expectRefused(ctx, {
      MAC_IDENTITY: 'Fixture Identity', MAC_TEAM_ID: 'FIXTURE123', MAC_KEYCHAIN_PROFILE: profile,
    });
  });
  // 5. A wildcard profile (<team>.*) covers the helper id and the group.
  withCheckout((ctx) => {
    const profile = profileFile(ctx, profilePlist('FIXTURE123', 'FIXTURE123.*', 'FIXTURE123.*'));
    expectAuthorized(ctx, {
      MAC_IDENTITY: 'Fixture Identity', MAC_TEAM_ID: 'FIXTURE123', MAC_KEYCHAIN_PROFILE: profile,
    });
  });
  // 6. An empty Entitlements dictionary followed by an unrelated one with the granting values:
  // refused, nothing signed. This is the fail-open shape a text search accepts.
  withCheckout((ctx) => {
    const profile = profileFile(ctx, misplacedGrantProfile('FIXTURE123', false));
    expectRefused(ctx, {
      MAC_IDENTITY: 'Fixture Identity', MAC_TEAM_ID: 'FIXTURE123', MAC_KEYCHAIN_PROFILE: profile,
    });
  });
  // 7. The granting values nested inside Entitlements: also refused, nothing signed.
  withCheckout((ctx) => {
    const profile = profileFile(ctx, misplacedGrantProfile('FIXTURE123', true));
    expectRefused(ctx, {
      MAC_IDENTITY: 'Fixture Identity', MAC_TEAM_ID: 'FIXTURE123', MAC_KEYCHAIN_PROFILE: profile,
    });
  });
  // 8. A profile that grants the helper id and group but carries no team identifier: refused,
  // nothing signed. The check used to skip the comparison for an empty value and accept it.
  withCheckout((ctx) => {
    const profile = profileFile(ctx, profilePlist('FIXTURE123', undefined, undefined, null));
    expectRefused(ctx, {
      MAC_IDENTITY: 'Fixture Identity', MAC_TEAM_ID: 'FIXTURE123', MAC_KEYCHAIN_PROFILE: profile,
    });
  });
  // 9. An empty team identifier: refused the same way.
  withCheckout((ctx) => {
    const profile = profileFile(ctx, profilePlist('FIXTURE123', undefined, undefined, ''));
    expectRefused(ctx, {
      MAC_IDENTITY: 'Fixture Identity', MAC_TEAM_ID: 'FIXTURE123', MAC_KEYCHAIN_PROFILE: profile,
    });
  });
  // 10. A non-string (integer) team identifier: refused, never coerced to an empty string.
  withCheckout((ctx) => {
    const profile = profileFile(ctx, profilePlist('FIXTURE123', undefined, undefined, 1234567890));
    expectRefused(ctx, {
      MAC_IDENTITY: 'Fixture Identity', MAC_TEAM_ID: 'FIXTURE123', MAC_KEYCHAIN_PROFILE: profile,
    });
  });
  // 11. A nested helper signed by another team: the identity sweep refuses the app after it
  // verifies, and nothing is shipped.
  withCheckout((ctx) => {
    const result = run(ctx, {
      MAC_IDENTITY: 'Fixture Identity', MAC_TEAM_ID: 'FIXTURE123', CODESIGN_MIXED: '1',
    });
    assert.notEqual(result.status, 0, 'the build accepted mixed signing identities');
    assert.match(result.stderr, /identities/);
    assert.equal(fs.existsSync(path.join(ctx.mac, 'dist/TwinDesk Fork.app')), false);
  });

  // The packaging itself, on one ordinary build: exactly the helpers and locales this build
  // staged, no leftovers from an earlier one, and a cleaned work directory.
  withCheckout((ctx) => {
    const result = run(ctx, { MAC_IDENTITY: 'Fixture Identity', MAC_TEAM_ID: 'FIXTURE123' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const app = path.join(ctx.mac, 'dist/TwinDesk Fork.app');
    assert.ok(fs.existsSync(path.join(app, 'Contents/MacOS/TwinDesk')), 'the app was built');
    // The app itself keeps the ordinary entitlements: no keychain group.
    assert.doesNotMatch(fs.readFileSync(path.join(ctx.tmp, 'entitlements', 'TwinDesk Fork.app'), 'utf8'),
      /keychain-access-groups/);
    // Exactly the helpers this build staged, and nothing else. build-app.sh copies this fixed
    // list (plus notification-permission.node only when the helper build made it, which this
    // fixture's helper stub does not); twindesk-vcam, twindesk-camera and macshare-share go
    // elsewhere in the app, so their presence here is an extra.
    assert.deepEqual(
      fs.readdirSync(path.join(app, 'Contents/Resources/app/mac-helper/.build/release')).sort(),
      [
        'libtwindesk-nowplaying.dylib',
        'macshare-calls',
        'macshare-dockstub',
        'macshare-helper',
        'macshare-helper-multi',
        'macshare-iosusb',
        'twindesk-gmessages',
        'twindesk-gmessages-transport',
        'twindesk-keychain',
        'twindesk-network',
      ], 'exactly the helper binaries this build staged');
    // The app's own locales are copied as a fixed list: one extra or one missing .lproj is a
    // packaging bug.
    assert.deepEqual(
      fs.readdirSync(path.join(app, 'Contents/Resources'))
        .filter((name) => name.endsWith('.lproj')).sort(),
      [
        'de.lproj', 'es.lproj', 'he.lproj', 'pt-BR.lproj',
        'ru.lproj', 'tr.lproj', 'zh-Hans.lproj', 'zh-Hant.lproj',
      ], 'exactly the app locale directories');
    // Electron ships more locales than the app advertises; the build keeps the advertised
    // family (the stub ships fr, which must be removed) and requires the core eight.
    assert.deepEqual(
      fs.readdirSync(path.join(app,
        'Contents/Frameworks/Electron Framework.framework/Versions/A/Resources'))
        .filter((name) => name.endsWith('.lproj')).sort(),
      [
        'Base.lproj', 'de.lproj', 'en.lproj', 'es.lproj', 'he.lproj',
        'pt_BR.lproj', 'ru.lproj', 'tr.lproj', 'zh_CN.lproj', 'zh_TW.lproj',
      ], 'exactly the Electron locale directories');
    // A helper from an earlier build is not packaged when this build cannot make it.
    for (const rel of [
      `ios-signer/bin/${arch}/twindesk-ios-signer`,
      `ios-control/bin/${arch}/twindesk-ios-control`,
    ]) {
      assert.equal(fs.existsSync(path.join(app, 'Contents/Resources/app', rel)), false,
        `an earlier build's ${rel} was packaged`);
    }
    // The stage and the intermediate app are made anew, and a previous-before copy is not a source.
    assert.equal(fs.existsSync(path.join(app, 'Contents/Resources/app/mac/STALE-STAGE')), false, 'stale stage file');
    assert.equal(fs.existsSync(path.join(app, 'STALE-APP')), false, 'stale intermediate app');
    assert.equal(fs.existsSync(path.join(app, 'Contents/Resources/app/STALE-PREVIOUS')), false, 'previous-before copy');
    // The packager's own work directory (the stage and the intermediate app inside it) is
    // cleaned on exit, whatever happened: nothing named .build.* stays in dist.
    assert.deepEqual(
      fs.readdirSync(path.join(ctx.mac, 'dist')).filter((name) => name.startsWith('.build.')),
      [], 'the work directory was cleaned');
  });
  console.log('build-app-stale: ok');
}

main();
