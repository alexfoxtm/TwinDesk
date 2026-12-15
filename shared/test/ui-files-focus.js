// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files page on the Mac: the keyboard focus ring must stay visible on every control, in
// light and dark, in Direct and Multi-device. The kit's soft accent halo is only about
// 1.2:1 on the surfaces this page paints, so the page has to give the ring its own,
// stronger colour. Measured here as WCAG contrast, not read as a colour name.
// Run: node shared/test/ui-files-focus.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.join(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const WINDOWS = [
  { name: 'Direct', pages: 'mac/control-pages.css', control: 'mac/control.css' },
  { name: 'Multi-device', pages: 'mac/mesh/control-pages.css', control: 'mac/mesh/control.css' },
];
// The page's focus ring sits beside these surfaces: the card and the page behind it, the
// tab bar's tinted strip, and a control's own fill.
const SURFACES = ['card', 'content', 'tab-bar', 'control'];

// ---- CSS bits we need: tokens, var(), color-mix() and the page's focus rule ----

function mediaBlock(css, query) {
  const m = new RegExp(`@media\\s*\\(${query}\\)\\s*\\{`).exec(css);
  if (!m) return ['', css];
  const start = m.index + m[0].length;
  let depth = 1;
  let i = start;
  for (; i < css.length && depth; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') depth--;
  }
  return [css.slice(start, i - 1), css.slice(0, m.index) + css.slice(i)];
}
const declarations = (body) => [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim()]);
function rootOf(css) {
  const m = /:root\s*\{([^}]*)\}/.exec(css);
  return m ? Object.fromEntries(declarations(m[1])) : {};
}
function tokens(css) {
  const [dark, rest] = mediaBlock(css, 'prefers-color-scheme:\\s*dark');
  const light = rootOf(rest);
  return { light, dark: { ...light, ...rootOf(dark) } };
}

function resolve(value, tok) {
  let v = String(value).trim();
  for (let i = 0; i < 50; i++) {
    const m = /var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/.exec(v);
    if (!m) break;
    const replacement = tok[m[1]] !== undefined ? tok[m[1]] : (m[2] || '');
    v = v.slice(0, m.index) + replacement + v.slice(m.index + m[0].length);
  }
  return v;
}
function splitTop(s) {
  const parts = [];
  let depth = 0, at = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth--;
    else if (s[i] === ',' && depth === 0) { parts.push(s.slice(at, i)); at = i + 1; }
  }
  parts.push(s.slice(at));
  return parts.map((p) => p.trim());
}

// { r, g, b } 0–255 and a 0–1 alpha.
function color(value) {
  const v = String(value).trim();
  if (v === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (v === 'white') return { r: 255, g: 255, b: 255, a: 1 };
  if (v === 'black') return { r: 0, g: 0, b: 0, a: 1 };
  const hex = /^#([0-9a-f]{3,8})$/i.exec(v);
  if (hex) {
    const h = hex[1].length <= 4 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    return {
      r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    };
  }
  const rgb = /^rgba?\(([^)]*)\)$/i.exec(v);
  if (rgb) {
    const [r, g, b, a = '1'] = rgb[1].split(/[\s,/]+/).filter(Boolean);
    const n = (x) => (String(x).endsWith('%') ? Math.round(parseFloat(x) * 2.55) : parseFloat(x));
    return { r: n(r), g: n(g), b: n(b), a: parseFloat(a) };
  }
  const mix = /^color-mix\(\s*in srgb\s*,\s*([\s\S]+)\)$/i.exec(v);
  if (mix) {
    const [first, second] = splitTop(mix[1]);
    const one = /^(.*?)\s+(\d+(?:\.\d+)?)%$/.exec(first);
    const two = /^(.*?)\s+(\d+(?:\.\d+)?)%$/.exec(second);
    const a = color(one ? one[1] : first);
    const b = color(two ? two[1] : second);
    const p = (one ? parseFloat(one[2]) : two ? 1 - parseFloat(two[2]) : 50) / 100;
    // CSS mixes with premultiplied alpha, so a mix with transparent is a fainter tint.
    const aOut = a.a * p + b.a * (1 - p);
    const channel = (ca, cb) => (aOut ? (ca * a.a * p + cb * b.a * (1 - p)) / aOut : 0);
    return { r: channel(a.r, b.r), g: channel(a.g, b.g), b: channel(a.b, b.b), a: aOut };
  }
  throw new Error(`cannot read colour ${JSON.stringify(v)}`);
}

const over = (fg, bg) => {
  const a = fg.a + bg.a * (1 - fg.a);
  const mix = (f, b) => (a ? (f * fg.a + b * bg.a * (1 - fg.a)) / a : 0);
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a };
};
const luminance = (c) => {
  const lin = (x) => { x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
};
function contrast(fg, bg) {
  const solid = over(fg, bg);
  const hi = Math.max(luminance(solid), luminance(bg));
  const lo = Math.min(luminance(solid), luminance(bg));
  return (hi + 0.05) / (lo + 0.05);
}

// The page's own focus rule, and the ring it draws: its spread and its colour.
function focusRing(css) {
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, body]) => ({ selector: selector.trim(), body }))
    .filter((r) => r.selector.split(',').some((one) => one.trim() === '#page-files :focus-visible'));
  assert.equal(rules.length, 1, 'exactly one #page-files :focus-visible rule');
  const shadow = /(?:^|;)\s*box-shadow\s*:\s*([^;]+)/.exec(rules[0].body);
  assert.ok(shadow, 'the Files focus rule draws a box-shadow ring');
  const layer = splitTop(shadow[1]).at(-1);
  const m = /^\s*0\s+0\s+0\s+(\d+(?:\.\d+)?)px\s+([\s\S]+)$/.exec(layer);
  assert.ok(m, `the ring is a spread with a colour: ${layer}`);
  return { spread: parseFloat(m[1]), colour: m[2].trim() };
}

function surfaces(tok) {
  const tabBar = over(color(tok['--nav-hover']), color(tok['--content']));
  return {
    card: color(tok['--card']),
    content: color(tok['--content']),
    'tab-bar': tabBar,
    control: color(tok['--control']),
  };
}

for (const window of WINDOWS) {
  test(`the Files focus ring is at least 3:1 on every surface, light and dark (${window.name})`, () => {
    const pages = read(window.pages);
    const { light, dark } = tokens(read(window.control));
    const ring = focusRing(pages);
    // Same 3 px extent as the kit's halo it replaces: the ring reaches no further, so it
    // cannot newly clip inside a card or move anything.
    assert.ok(ring.spread <= 3, `the ring spreads ${ring.spread} px, no more than the kit's 3 px`);
    for (const [scheme, tok] of [['light', light], ['dark', dark]]) {
      const colour = color(resolve(ring.colour, tok));
      for (const [name, surface] of Object.entries(surfaces(tok))) {
        const ratio = contrast(colour, surface);
        assert.ok(ratio >= 3, `${scheme} ${name}: the focus ring is ${ratio.toFixed(2)}:1, under 3:1`);
      }
    }
  });
}
