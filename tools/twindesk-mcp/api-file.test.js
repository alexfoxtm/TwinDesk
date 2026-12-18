// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// apiFile(): the MCP server reads the Local API file from the fork's own profile, where the app
// writes it (mac/store.js), not upstream MacShare's. TWINDESK_API_FILE and MACSHARE_PROFILE still win.
// Run: node tools/twindesk-mcp/api-file.test.js
'use strict';

const assert = require('assert');
const os = require('os');
const path = require('path');
const { apiFile } = require('./server.js');

const FORK = 'io.github.alexfoxtm.twindesk';
const saved = { TWINDESK_API_FILE: process.env.TWINDESK_API_FILE, MACSHARE_PROFILE: process.env.MACSHARE_PROFILE };
try {
  delete process.env.TWINDESK_API_FILE;
  delete process.env.MACSHARE_PROFILE;
  const def = apiFile();
  assert.deepStrictEqual(defaultProfile(def), FORK, `default profile: ${def}`);
  assert.ok(!def.split(path.sep).includes('MacShare'), `reads MacShare: ${def}`);

  const profile = path.join(os.tmpdir(), 'twindesk-profile-test');
  process.env.MACSHARE_PROFILE = profile;
  assert.strictEqual(apiFile(), path.join(profile, 'local-api.json'), 'MACSHARE_PROFILE');

  const file = path.join(os.tmpdir(), 'twindesk-local-api-test.json');
  process.env.TWINDESK_API_FILE = file;
  assert.strictEqual(apiFile(), file, 'TWINDESK_API_FILE');
  console.log('twindesk-mcp api file: all passed');
} finally {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

function defaultProfile(file) {
  assert.strictEqual(path.basename(file), 'local-api.json');
  return path.basename(path.dirname(file));
}
