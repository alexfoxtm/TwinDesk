// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Glass: the sticky update banner frosts what scrolls under it (a backdrop blur), instead of
// letting it read through; the prefixed and standard declarations must agree.
// Run: node shared/test/ui-glass-updater-banner.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.join(__dirname, '../..');
const glass = fs.readFileSync(path.join(ROOT, 'shared/ui-glass.css'), 'utf8');
const updater = fs.readFileSync(path.join(ROOT, 'shared/updater.css'), 'utf8');

const rules = (css, selector) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => m[1].split(',').some((s) => s.trim() === selector))
  .map((m) => m[2]);

test('the update banner is sticky, so what passes under it needs the blur', () => {
  assert.match(rules(updater, '.updater-banner')[0], /position:\s*sticky/);
});

test('Glass blurs under the update banner, prefixed and standard alike', () => {
  const found = rules(glass, '.glass .updater-banner');
  assert.equal(found.length, 1, 'one Glass rule for the banner');
  const standard = /(?:^|;)\s*backdrop-filter:\s*([^;]+)/.exec(found[0]);
  const prefixed = /(?:^|;)\s*-webkit-backdrop-filter:\s*([^;]+)/.exec(found[0]);
  assert.ok(standard, 'the standard backdrop-filter is set');
  assert.ok(prefixed, 'the -webkit- backdrop-filter is set');
  assert.equal(prefixed[1].trim(), standard[1].trim(), 'both prefixes blur the same');
  assert.match(standard[1], /^blur\(\d+px\)$/, 'it is a real blur, not none');
});
