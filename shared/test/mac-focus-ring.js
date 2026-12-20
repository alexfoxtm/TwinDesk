// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One keyboard focus ring on the Mac main window's controls (#292): sidebar rows, phone tiles,
// switches, buttons and selects keep a real outline, never a 12-22 % accent tint, and a
// :focus-visible rule that clears the outline must put something else visible in its place.
// Run with: node shared/test/mac-focus-ring.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const FILES = ['mac/control.css', 'mac/mesh/control.css', 'shared/aurora-shell.css'];
// The controls the main window leans on. Each must keep at least one real outline rule.
const REQUIRED = new Map([
  ['mac/control.css', ['.nav-item', '.phone-tile', '.switch', '.btn', 'select']],
  ['mac/mesh/control.css', ['.nav-item', '.phone-tile', '.switch', '.btn', 'select', '.tile-forget']],
  ['shared/aurora-shell.css', ['button.au-dev', '.au-command']],
]);
// The active row is filled with the accent itself, so the ordinary accent ring is invisible on it.
// Its own :focus-visible rule must draw a color other than the fill, still inside the row (#292).
const ACTIVE = new Map([
  ['mac/control.css', ['.nav-item', '.phone-tile']],
  ['mac/mesh/control.css', ['.nav-item', '.phone-tile']],
]);

// Every rule block, comments stripped. An inner rule of an @media block is read on its own.
function rules(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(text))) {
    const selector = m[1].trim();
    const decls = [];
    for (const part of m[2].split(';')) {
      const at = part.indexOf(':');
      if (at < 0) continue;
      decls.push([part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()]);
    }
    out.push({ selector, decls, parts: selector.split(',').map((s) => s.trim()) });
  }
  return out;
}

const isNone = (value) => /^(none|0(px)?)(\s|$)/i.test(value);
// The last outline wins: a later declaration overrides an earlier one, so only it is read.
function lastOutline(rule) {
  const outlines = rule.decls.filter(([p]) => p === 'outline').map(([, v]) => v);
  return outlines.length ? outlines[outlines.length - 1] : '';
}
const OUTLINE_WORDS = /\b\d+(?:\.\d+)?px\b|\b(?:solid|dashed|dotted|double|groove|ridge|inset|outset|none|auto)\b/g;
// A fully transparent color draws nothing. `transparent` inside color-mix is only a component,
// so the color is compared whole, after the width and style words are removed.
function isTransparent(value) {
  if (isNone(value)) return false;
  const color = value.replace(OUTLINE_WORDS, '').trim();
  return /^transparent$/i.test(color) || /^rgba?\([^)]*,\s*0(?:\.0+)?\s*\)$/i.test(color);
}
const isVisible = (value) => value !== '' && !isNone(value) && !isTransparent(value);
function read(rule) {
  const value = lastOutline(rule);
  return {
    noneOutline: value !== '' && (isNone(value) || isTransparent(value)),
    realOutline: isVisible(value) && !/--accent-soft/.test(value),
    soft: rule.decls.some(([, v]) => /--accent-soft/.test(v)),
  };
}
const focuses = (rule, base) =>
  rule.parts.some((part) => part.includes(':focus-visible') && part.includes(base));
const focusedActive = (rule, base) =>
  rule.parts.some((part) => part.includes(':focus-visible') && part.includes(base) && part.includes('.active'));

// The color of a rule's winning outline, with the width and style words removed. A cleared or
// invisible outline has no color.
function outlineColor(rule) {
  const value = lastOutline(rule);
  return isVisible(value) ? value.replace(OUTLINE_WORDS, '').trim() : '';
}
function outlineOffset(rule) {
  const found = rule.decls.find(([p]) => p === 'outline-offset');
  const m = found && /^(-?\d+(?:\.\d+)?)px$/.exec(found[1].trim());
  return m ? Number(m[1]) : null;
}
// The active row's fill, or a tint of it, is not a ring you can see on that fill.
const isAccentFill = (color) => /^(var\(--accent\)|AccentColor)$/.test(color) || /--accent-soft/.test(color);

const problems = [];
for (const rel of FILES) {
  const all = rules(fs.readFileSync(path.join(root, rel), 'utf8'));
  const focused = all.filter((rule) => rule.selector.includes(':focus-visible'));
  assert.ok(focused.length > 0, `${rel} has :focus-visible rules to check`);
  for (const rule of focused) {
    const { noneOutline, realOutline, soft } = read(rule);
    if (noneOutline && !realOutline) {
      problems.push(`${rel}: "${rule.selector}" clears the outline (none or transparent) with no replacement outline`);
    }
    if (soft && !realOutline) {
      problems.push(`${rel}: "${rule.selector}" uses --accent-soft as its only focus indicator`);
    }
  }
  for (const base of REQUIRED.get(rel)) {
    const matching = focused.filter((rule) => focuses(rule, base));
    assert.ok(matching.length > 0, `${rel}: ${base} has a :focus-visible rule`);
    if (!matching.some((rule) => read(rule).realOutline)) {
      problems.push(`${rel}: ${base} has no focus-visible rule with a real outline`);
    }
  }
  for (const base of ACTIVE.get(rel) || []) {
    const matching = focused.filter((rule) => focusedActive(rule, base));
    if (matching.length === 0) {
      problems.push(`${rel}: ${base}.active has no :focus-visible ring for its accent fill`);
      continue;
    }
    const contrasting = matching.some((rule) => {
      const color = outlineColor(rule);
      const offset = outlineOffset(rule);
      return color && !isAccentFill(color) && (offset === null || offset <= 0);
    });
    if (!contrasting) {
      problems.push(`${rel}: ${base}.active's :focus-visible ring does not contrast with the accent fill, or is drawn outside the row`);
    }
  }
}

assert.equal(problems.length, 0, 'the Mac focus ring is missing or a soft tint again:\n' + problems.join('\n'));
console.log(`mac-focus-ring: ok (${FILES.length} stylesheets, ${[...REQUIRED.values()].flat().length} required controls)`);
