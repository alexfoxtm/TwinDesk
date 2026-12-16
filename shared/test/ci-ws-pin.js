// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The CI test dependency pins: both "Install test dependencies" steps install the ws version
// mac/package.json declares as its minimum, the two lines agree, and every setup-node step reads
// the pinned .node-version file instead of a floating node-version. Text only: no install, no run.
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const problems = [];

// The minimum of the declared ws range: ^8.23.0 -> 8.23.0.
function minVersion(range) {
  if (typeof range !== 'string' || !range.trim()) return null;
  if (/\|/.test(range) || /\s-\s/.test(range)) return null; // not one simple range
  const m = range.match(/^[\s^~=<>v]*(\d+)\.(\d+)\.(\d+)/);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : null;
}

let workflow;
let nodeVersion;
let wsMin;
try {
  workflow = read('.github/workflows/test.yml');
  nodeVersion = read('.node-version').trim();
  const pkg = JSON.parse(read('mac/package.json'));
  wsMin = minVersion((pkg.dependencies && pkg.dependencies.ws) || (pkg.devDependencies && pkg.devDependencies.ws));
} catch (err) {
  console.error(`ci-ws-pin: cannot read a pinned file: ${err.message}`);
  process.exit(1);
}

if (!wsMin) problems.push('mac/package.json declares no simple ws range');
if (!/^\d+\.\d+\.\d+$/.test(nodeVersion)) {
  problems.push(`.node-version is not one exact version: ${JSON.stringify(nodeVersion)}`);
}

const lines = workflow.split(/\r?\n/);

// Both install lines, and only those, install exactly ws@<minimum>.
const installLines = lines.filter((line) => /\bws@/.test(line));
const expected = wsMin ? `ws@${wsMin}` : null;
if (installLines.length !== 2) {
  problems.push(`expected 2 ws install lines, found ${installLines.length}`);
}
for (const line of installLines) {
  const token = line.trim().split(/\s+/).pop();
  if (expected && token !== expected) {
    problems.push(`ws install is ${token}, expected ${expected}: ${line.trim()}`);
  }
}

// Every setup-node step pins the file, and none carries a floating node-version.
const setup = [];
const reported = new Set();
lines.forEach((line, i) => {
  if (/uses:\s*actions\/setup-node@/.test(line)) setup.push(i);
});
if (!setup.length) problems.push('no actions/setup-node step found');
for (const start of setup) {
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*-\s/.test(lines[i])) { end = i; break; }
  }
  const block = lines.slice(start, end);
  if (!block.some((line) => /node-version-file:\s*\.node-version\s*$/.test(line))) {
    problems.push(`setup-node at line ${start + 1} does not use node-version-file: .node-version`);
  }
  block.forEach((line, offset) => {
    if (/^\s*node-version\s*:/.test(line)) {
      reported.add(start + offset);
      problems.push(`setup-node at line ${start + 1} sets a floating node-version: ${line.trim()}`);
    }
  });
}
// A node-version outside a setup-node step is still a floating pin, not a file.
lines.forEach((line, i) => {
  if (!reported.has(i) && /^\s*node-version\s*:/.test(line)) {
    problems.push(`floating node-version at line ${i + 1}: ${line.trim()}`);
  }
});

if (problems.length) {
  for (const problem of problems) console.error(`ci-ws-pin: ${problem}`);
  process.exit(1);
}
console.log(`ci-ws-pin: both installs ${expected}, ${setup.length} setup-node step(s) read .node-version (${nodeVersion})`);
