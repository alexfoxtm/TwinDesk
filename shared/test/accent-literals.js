// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One accent: no stylesheet under mac/ or shared/ names the old fixed accent blues.
// mac/phoneview.css is exempt while #267 owns it. Run with node shared/test/accent-literals.js.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const LITERAL = /#(?:0a84ff|007aff)\b/i;
// Exempt by path from the repository root, each with the issue that owns it.
const ALLOW = new Map([['mac/phoneview.css', '#267']]);

function cssFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    // Packaged apps include copies of the web and Android styles, outside the Mac accent rules.
    if (entry.isDirectory() && (full === path.join(root, 'mac', 'dist') || entry.name === 'node_modules')) continue;
    if (entry.isDirectory()) out.push(...cssFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.css')) out.push(full);
  }
  return out;
}

const files = ['mac', 'shared'].flatMap((dir) => cssFiles(path.join(root, dir)));
assert.ok(files.length > 25, `the walk found the stylesheets (${files.length})`);
for (const [rel, issue] of ALLOW) {
  assert.ok(fs.existsSync(path.join(root, rel)), `${rel} is exempt for ${issue} but no longer exists; drop the exemption`);
}

const hits = [];
for (const file of files) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  if (ALLOW.has(rel)) continue;
  fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (LITERAL.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
  });
}
assert.equal(hits.length, 0, 'the old fixed accent blue is back; use var(--accent), or var(--accent-soft) for a tint:\n' + hits.join('\n'));

console.log(`accent-literals: ok (${files.length} stylesheets, ${ALLOW.size} exempt)`);
