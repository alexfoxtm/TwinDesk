// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One keyboard focus ring on the Mac main window's controls (#292): sidebar rows, phone tiles,
// switches, buttons and selects keep a real outline, never a 12-22 % accent tint, and a
// :focus-visible rule that clears the outline must put something else visible in its place.
// The Settings window (#238) holds to the same ring on its toolbar tabs and accent swatches.
// Run with: node shared/test/mac-focus-ring.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const FILES = ['mac/control.css', 'mac/mesh/control.css', 'shared/aurora-shell.css', 'mac/settings.css'];
// The controls the Mac windows lean on. Each must keep at least one real outline rule.
const REQUIRED = new Map([
  ['mac/control.css', ['.nav-item', '.phone-tile', '.switch', '.btn', 'select']],
  ['mac/mesh/control.css', ['.nav-item', '.phone-tile', '.switch', '.btn', 'select', '.tile-forget']],
  ['shared/aurora-shell.css', ['button.au-dev', '.au-command']],
  ['mac/settings.css', ['.settings-tab']],
]);
const PAGE_FILES = ['mac/control-pages.css', 'mac/mesh/control-pages.css'];
const PAGE_RINGS = [
  '.tl-search', '.tl-chips button', 'input[type="text"]', '#page-clipboard .clip-sort',
  '.hist-item[tabindex]', '#page-files .hist-item[tabindex]', '#page-clipboard .clip-row',
  'body > .clip-menu .clip-menu-item',
];
const FORCED = /@media\s*\(forced-colors:\s*active\)\s*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g;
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

const stylesheet = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const forcedCss = (css) => (css.match(FORCED) || []).join('\n');

// Both windows load the shell after control-pages.css. Its forced-colors rules must replace
// the Files shadow and use the system foreground inside a Highlight-filled sidebar row.
const shell = rules(forcedCss(stylesheet('shared/aurora-shell.css')));
for (const [selector, color] of [
  ['#page-files :focus-visible', 'Highlight'],
  ['.au-shell #nav .nav-item.active:focus-visible', 'HighlightText'],
  ['.au-shell #sidebar .phone-tile.active:focus-visible', 'HighlightText'],
]) {
  const rule = shell.findLast((r) => r.parts.includes(selector));
  if (!rule || lastOutline(rule) !== `2px solid ${color}`) {
    problems.push(`shared/aurora-shell.css: ${selector} needs a 2px solid ${color} outline under forced-colors: active`);
  } else if (color === 'HighlightText' && !(outlineOffset(rule) < -2)) {
    problems.push(`shared/aurora-shell.css: ${selector} must leave Highlight outside the inset ring`);
  }
}

// Check the page controls separately from the general Files shadow (ui-files-focus.js).
// Only .swatch in ui-look.css is rendered by the Settings window.
for (const [rel, controls] of [
  ['mac/settings.css', ['.settings-tab']], ['shared/ui-look.css', ['.swatch']],
  ...PAGE_FILES.map((file) => [file, PAGE_RINGS]),
]) {
  const css = stylesheet(rel);
  const normal = rules(css.replace(FORCED, ''));
  const forced = rules(forcedCss(css));
  const ring = (list, base) => list.findLast((rule) => rule.parts.includes(`${base}:focus-visible`) && lastOutline(rule));
  for (const base of controls) {
    const regular = ring(normal, base);
    const highContrast = ring(forced, base);
    if (!regular || !/^2px solid var\(--accent(, AccentColor)?\)$/.test(lastOutline(regular))) {
      problems.push(`${rel}: ${base}:focus-visible has no 2px solid accent outline`);
    } else if ((base.includes('.hist-item') || base.endsWith('.clip-row')) && !(outlineOffset(regular) <= -2)) {
      problems.push(`${rel}: ${base}:focus-visible needs an inset outline inside its scrolling table`);
    }
    if (!highContrast || lastOutline(highContrast) !== '2px solid Highlight') {
      problems.push(`${rel}: ${base}:focus-visible has no Highlight outline under forced-colors: active`);
    }
  }
  if (!PAGE_FILES.includes(rel)) continue;
  const selected = '#page-clipboard .clip-row[aria-selected="true"]';
  const fill = forced.findLast((rule) => rule.parts.includes(selected));
  if (!fill || !fill.decls.some(([p, v]) => p === 'background' && v === 'Highlight')) {
    problems.push(`${rel}: selected clipboard row needs a Highlight fill in forced colors`);
  }
  for (const [list, color] of [[normal, '#fff'], [forced, 'HighlightText']]) {
    const row = ring(list, selected);
    const button = ring(list, `${selected} .btn`);
    if (!row || lastOutline(row) !== `2px solid ${color}` || !(outlineOffset(row) < -2)) {
      problems.push(`${rel}: selected clipboard row needs an inset ${color} ring with fill on both sides`);
    }
    if (!button || lastOutline(button) !== `2px solid ${color}`) {
      problems.push(`${rel}: selected clipboard row actions need a ${color} ring`);
    }
  }
}
// The selected swatch's own ring is a box-shadow out to 4px in its color, which is also the accent.
// A focus rule must not replace that shadow, and the focus outline has to start beyond it.
const look = rules(fs.readFileSync(path.join(root, 'shared/ui-look.css'), 'utf8'));
for (const rule of look.filter((r) => r.parts.some((p) => p.startsWith('.swatch') && p.includes(':focus-visible')))) {
  if (rule.decls.some(([p]) => p === 'box-shadow')) {
    problems.push(`shared/ui-look.css: "${rule.selector}" sets box-shadow, which replaces the selected swatch's ring`);
  }
}
const selected = look.filter((rule) => rule.parts.includes('.swatch.on:focus-visible'));
if (!selected.some((rule) => outlineOffset(rule) > 4)) {
  problems.push('shared/ui-look.css: the focused selected swatch has no outline outside its selection ring');
}

assert.equal(problems.length, 0, 'the Mac focus ring is missing or a soft tint again:\n' + problems.join('\n'));
console.log(`mac-focus-ring: ok (${FILES.length} window stylesheets, ${PAGE_FILES.length} page stylesheets, Settings swatches)`);
