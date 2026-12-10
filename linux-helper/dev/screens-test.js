// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Builds and runs the monitor-geometry test (screens-test.c) with the real screens.c, against
// test-only X11 stand-ins, so it runs on a Mac or a CI box with no X server:
//   node linux-helper/dev/screens-test.js
// Exit code 1 when a check fails or the build does.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = __dirname;
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-screens-')), 'screens-test');
const cc = process.env.CC || 'cc';
try {
  execFileSync(cc, ['-O1', '-Wall', '-Wextra', '-I', path.join(dir, 'x11-stub'), '-I', path.join(dir, '..', 'src'),
    '-o', out, path.join(dir, 'screens-test.c'), path.join(dir, '..', 'src', 'screens.c')], { stdio: 'inherit' });
} catch (_) {
  console.error('screens-test: the build failed');
  process.exit(1);
}
try {
  execFileSync(out, [], { stdio: 'inherit' });
} catch (e) {
  process.exit(e.status || 1);
}
