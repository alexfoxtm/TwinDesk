// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Android version-code contract: the phone and TV Gradle builds both compute
// versionCode = 100000 + the fork build in ios/ForkBuild.xcconfig, and both versionNames are
// the one marketing version. This reads the three source files; it runs no Gradle.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const CONFIG = 'ios/ForkBuild.xcconfig';
const GRADLE = ['android/app/build.gradle.kts', 'android-tv/app/build.gradle.kts'];
const OFFSET = 100_000;

// The build, parsed exactly as the Gradle builds parse it: one positive numeric assignment.
function forkBuild(config = read(CONFIG)) {
  const assignments = [...config.matchAll(/^CURRENT_PROJECT_VERSION = ([1-9][0-9]{0,3})$/gm)];
  assert.equal(assignments.length, 1, `one positive numeric build (1–9999) in ${CONFIG}`);
  return Number(assignments[0][1]);
}

// The Kotlin Regex literal, run as JavaScript (Kotlin's inline (?m) becomes the m flag).
function kotlinRegex(source, file) {
  const literals = [...source.matchAll(/Regex\("([^"]*)"\)/g)]
    .map((m) => m[1]).filter((pattern) => pattern.includes('CURRENT_PROJECT_VERSION'));
  assert.equal(literals.length, 1, `${file}: one Regex literal for the fork build`);
  let pattern = literals[0];
  let flags = 'g'; // findAll: every assignment
  if (pattern.startsWith('(?m)')) {
    pattern = pattern.slice(4);
    flags += 'm';
  }
  return new RegExp(pattern, flags);
}

// The one user-visible version, from the iOS project settings.
function marketingVersion() {
  const values = [...read('ios/project.yml').matchAll(/^\s*MARKETING_VERSION:\s*"?([^"\s]+)"?\s*$/gm)]
    .map((m) => m[1]);
  assert.equal(values.length, 1, 'ios/project.yml: one MARKETING_VERSION');
  return values[0];
}

const build = forkBuild();
const version = marketingVersion();

for (const file of GRADLE) {
  const source = read(file);

  // Both builds read the same file, not a copied number.
  const sources = [...source.matchAll(/fileContents\(rootProject\.layout\.projectDirectory\.file\("([^"]+)"\)\)/g)];
  assert.equal(sources.length, 1, `${file}: one ForkBuild source`);
  assert.equal(sources[0][1], `../${CONFIG}`, `${file}: the fork build comes from ${CONFIG}`);

  // The build's own parser agrees with the file.
  const parsed = [...read(CONFIG).matchAll(kotlinRegex(source, file))];
  assert.equal(parsed.length, 1, `${file}: its parser finds exactly one assignment`);
  assert.equal(Number(parsed[0][1]), build, `${file}: its parser reads the same build`);

  // versionCode = 100000 + that build, evaluated here without Gradle.
  const codes = [...source.matchAll(/^\s*versionCode\s*=\s*([^\n]+)$/gm)]
    .map((m) => m[1].replace(/\/\/.*$/, '').trim());
  assert.equal(codes.length, 1, `${file}: one versionCode`);
  const formula = /^(\d[\d_]*)\s*\+\s*forkBuild$/.exec(codes[0]);
  assert.ok(formula, `${file}: versionCode is a literal plus forkBuild, not '${codes[0]}'`);
  assert.equal(Number(formula[1].replace(/_/g, '')) + build, OFFSET + build,
    `${file}: versionCode is ${OFFSET} + the fork build`);

  // versionName is the marketing version, not a second number to keep in step.
  const names = [...source.matchAll(/^\s*versionName\s*=\s*"([^"]*)"$/gm)].map((m) => m[1]);
  assert.equal(names.length, 1, `${file}: one versionName`);
  assert.equal(names[0], version, `${file}: versionName is the marketing version`);
}

console.log(`version-code: ${version} (${build}); phone and TV codes are ${OFFSET + build}`);
