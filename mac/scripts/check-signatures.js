#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One signing identity for every Mach-O in a Mac app: the same leaf certificate and team, and the
// expected Apple Development identity when one is given. Run after mac/build-app.sh signs the
// bundle: node mac/scripts/check-signatures.js "mac/dist/TwinDesk Fork.app" "Apple Development: "
// It reads signatures only; it launches nothing and changes nothing.
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const MACHO = new Set([0xfeedface, 0xfeedfacf, 0xcafebabe, 0xcafebabf]);

function isMachO(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(4);
    if (fs.readSync(fd, head, 0, 4, 0) !== 4) return false;
    const be = head.readUInt32BE(0);
    const le = head.readUInt32LE(0);
    return MACHO.has(be) || MACHO.has(le);
  } catch (_) {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function machOFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && isMachO(file)) out.push(file);
    }
  };
  walk(root);
  return out;
}

// codesign's verbose output: the leaf Authority is the first one, then the chain.
function parse(output) {
  const text = String(output);
  const authorities = [...text.matchAll(/^Authority=(.+)$/gm)].map((m) => m[1]);
  const team = (text.match(/^TeamIdentifier=(.+)$/m) || [])[1] || '';
  return { authority: authorities[0] || '', team };
}

function check(root, expected = '') {
  const files = machOFiles(root);
  const rows = files.map((file) => {
    const run = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=4', file], { encoding: 'utf8' });
    const output = `${run.stdout || ''}${run.stderr || ''}`;
    return { file, ...parse(output) };
  });
  const identities = new Set(rows.map((r) => `${r.authority}\t${r.team}`));
  const unsigned = rows.filter((r) => !r.authority);
  const mismatch = expected ? rows.filter((r) => !r.authority.startsWith(expected)) : [];
  return { files: files.length, identities: [...identities], unsigned, mismatch, rows };
}

function main(argv) {
  const root = argv[2];
  const expected = argv[3] || '';
  if (!root) {
    process.stderr.write('usage: check-signatures.js <app-bundle> [expected-authority-prefix]\n');
    process.exit(2);
  }
  const result = check(root, expected);
  if (!result.files) {
    process.stderr.write('error: no Mach-O code found\n');
    process.exit(1);
  }
  if (result.identities.length !== 1 || result.unsigned.length || result.mismatch.length) {
    process.stderr.write(`error: ${result.files} Mach-O files carry ${result.identities.length} identities: ${result.identities.join(', ')}\n`);
    const shown = [...result.unsigned, ...result.mismatch];
    for (const r of (shown.length ? shown : result.rows).slice(0, 8)) {
      process.stderr.write(`  ${r.authority || 'unsigned'}\t${r.team || 'no team'}\t${path.relative(root, r.file)}\n`);
    }
    process.exit(1);
  }
  process.stdout.write(`${result.files} Mach-O files, one identity: ${result.identities[0]}\n`);
}

if (require.main === module) main(process.argv);

module.exports = { isMachO, machOFiles, parse, check };
