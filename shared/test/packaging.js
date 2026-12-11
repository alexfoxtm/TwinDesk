// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
'use strict';

// Every shared module an app requires has to be in its installer. A list kept by hand once left the
// Windows installer without shared/mesh.js: the installed app died at start ("Cannot find module").
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
for (const rel of ['windows', 'linux', 'windows-helper', 'linux-helper', 'flake.nix', 'nix',
  'shared/airplay', 'shared/fullkvm', 'shared/portable-files-relay.js', 'shared/files-mesh.js',
  'ios-control/build.cmd', 'ios-signer/build.cmd']) {
  assert.ok(!fs.existsSync(path.join(ROOT, rel)), `retired host path must stay absent: ${rel}`);
}
for (const name of ['build-windows', 'release-windows', 'store-windows', 'winget', 'build-linux', 'build-aur']) {
  assert.ok(!fs.existsSync(path.join(ROOT, '.github', 'workflows', `${name}.yml`)), `retired workflow: ${name}`);
}
const shared = fs.readdirSync(path.join(ROOT, 'shared')).filter((f) => f.endsWith('.js'));

// 1. what the apps require from shared/ exists there (the app folders and their multi-device mesh/ folders)
const required = new Set();
for (const dir of ['mac', 'mac/mesh']) {
  if (!fs.existsSync(path.join(ROOT, dir))) continue;
  for (const f of fs.readdirSync(path.join(ROOT, dir)).filter((n) => n.endsWith('.js'))) {
    for (const m of read(`${dir}/${f}`).matchAll(/require\('(?:\.\.\/)+shared\/([a-z0-9-]+(?:\.js)?)'\)/g)) {
      required.add(m[1].endsWith('.js') ? m[1] : `${m[1]}.js`);
    }
  }
}
for (const f of required) assert.ok(shared.includes(f), `shared/${f} is required but missing`);

// The Mac stages shared assets in groups.
const macBuild = read('mac/build-app.sh');
const stageShared = macBuild.split('\n').find((line) => line.startsWith('cp "$ROOT"/shared/*.js') && line.endsWith('"$STAGE/shared/"'));
assert.ok(stageShared, 'mac/build-app.sh copies every shared/*.js');
assert.ok(stageShared.includes('"$ROOT"/shared/*.html'), 'mac/build-app.sh copies every shared/*.html');
assert.ok(/cp -R "\$ROOT\/shared\/lang"/.test(macBuild), 'mac/build-app.sh stages shared/lang');
const stageMac = macBuild.split('\n').find((line) => line.startsWith('rsync -a ') && line.endsWith('./ "$STAGE/mac/"'));
assert.ok(stageMac, 'mac/build-app.sh stages the Mac app directory');
assert.ok(fs.existsSync(path.join(ROOT, 'mac', 'proximity-lock.js')) && !stageMac.includes('--exclude proximity-lock.js'), 'the Mac lock action is staged');
for (const file of ['proximity-lock.js',
  'proximity-lock-prompt.js', 'proximity-lock.html', 'preload-proximity-lock.js']) {
  assert.ok(fs.existsSync(path.join(ROOT, 'shared', file)), `shared/${file} is staged by the Mac installer`);
}

console.log(`packaging: passed (${required.size} shared modules required, all staged)`);
