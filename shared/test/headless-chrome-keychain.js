// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A fresh Chrome profile can still prompt for the macOS login keychain.
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

// Include shell commands and HTML fixtures. receipt.md records past runs verbatim.
const sites = execFileSync('git', [
  'grep', '-nIF', '--untracked', '-e', '--headless', '--', '.',
  ':!receipt.md', ':!shared/test/headless-chrome-keychain.js',
], { cwd: path.resolve(__dirname, '../..'), encoding: 'utf8' });

// Keep the switches together so one safe launch cannot mask another in the same file.
let count = 0;
for (const line of sites.trimEnd().split('\n')) {
  for (const args of line.split('--headless').slice(1)) {
    assert.match(args, /^(?:=[\w-]+)?(?:['"`],\s*['"`]|\s+)--use-mock-keychain(?:['"`]|\s|$)/,
      `Put --use-mock-keychain immediately after --headless at ${line.split(':', 2).join(':')}`);
    count++;
  }
}
assert.ok(count > 0);
console.log(`headless-chrome-keychain: ${count} launches use the mock keychain`);
