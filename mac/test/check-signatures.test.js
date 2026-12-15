// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node --test mac/test/check-signatures.test.js.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const S = require('../scripts/check-signatures.js');

test('the leaf authority and team are read from codesign output', () => {
  assert.deepEqual(
    S.parse('Authority=Apple Development: person (CERT)\nAuthority=Apple Worldwide Developer Relations Certification Authority\nTeamIdentifier=TEAM123456\n'),
    { authority: 'Apple Development: person (CERT)', team: 'TEAM123456' },
  );
  assert.deepEqual(S.parse('code object is not signed at all'), { authority: '', team: '' });
});

test('Mach-O files are told apart from text, and only they are listed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-signatures-'));
  try {
    const binary = path.join(dir, 'thing');
    fs.writeFileSync(binary, Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0]));
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not code');
    assert.equal(S.isMachO(binary), true);
    assert.equal(S.isMachO(path.join(dir, 'notes.txt')), false);
    assert.deepEqual(S.machOFiles(dir), [binary]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
