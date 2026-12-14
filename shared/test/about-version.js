// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The About version fact (shared/about.js versionLine): the marketing version and the fork build
// are separate inputs. The build is shown only when it is a real one, padded to three digits, and
// is never derived from the version or guessed when it is absent. Synthetic metadata only.
'use strict';

const assert = require('assert');
const { versionLine, forkBuild } = require('../about.js');

const cases = [
  ['3.3.4', '168', '3.3.4 (168)'],
  ['3.3.4', '1', '3.3.4 (001)'],
  ['3.3.4', '7', '3.3.4 (007)'],
  ['3.3.4', '999', '3.3.4 (999)'],
  ['3.3.4', '9999', '3.3.4 (9999)'],
  ['3.3.4-172', '168', '3.3.4-172 (168)'], // the marketing version is shown as it is
  ['  3.3.4 ', ' 168 ', '3.3.4 (168)'],
  ['3.3.4', '', '3.3.4'], // an older bundle has no build
  ['3.3.4', undefined, '3.3.4'],
  ['3.3.4', null, '3.3.4'],
  ['3.3.4', '0', '3.3.4'], // not a build: no "000"
  ['3.3.4', '10000', '3.3.4'],
  ['3.3.4', '-168', '3.3.4'],
  ['3.3.4', 'x', '3.3.4'],
  ['3.3.4', '168.1', '3.3.4'],
  ['', '168', ''], // no version: no fact, not " (168)"
  ['   ', '168', ''],
  [null, '168', ''],
  [undefined, undefined, ''],
];
for (const [version, build, want] of cases) {
  assert.strictEqual(versionLine(version, build), want, `${version} + ${build}`);
}

// The two facts stay independent: a different build changes only the parentheses, and the
// version is never taken from the build (nor the build from a version suffix).
for (const [a, b] of [['3.3.4', '3.3.5'], ['3.3.4', '3.3.4-172']]) {
  assert.strictEqual(versionLine(a, '168'), `${a} (168)`);
  assert.strictEqual(versionLine(b, '168'), `${b} (168)`);
}
assert.strictEqual(versionLine('3.3.4', ''), '3.3.4');
assert.strictEqual(versionLine('3.3.4-172', ''), '3.3.4-172');
assert.notStrictEqual(versionLine('3.3.4', '168'), versionLine('3.3.4', '169'));
for (const build of ['', '0', '10000', 'x', undefined]) {
  assert.ok(!versionLine('3.3.4', build).includes('('), `no invented build for ${build}`);
}

// The real reader gives versionLine a build only from ForkBuild.xcconfig's single assignment.
const build = forkBuild();
assert.ok(build === '' || /^[1-9][0-9]{0,3}$/.test(build), `forkBuild is a real build or none: ${build}`);

console.log('about-version: marketing version and fork build stay separate facts');
