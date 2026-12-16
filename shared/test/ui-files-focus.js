// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files page on the Mac: the keyboard focus ring must stay visible on every control, in
// light and dark, Direct and Multi-device, Glass and Simple, whatever accent is chosen.
// The accent is a runtime choice (General › Appearance: 13 swatches, the system colour, or
// any #rrggbb), so a ring mixed from it cannot be promised at 3:1. The page draws one of
// its own, independent of the accent. Measured here as WCAG contrast, not read as a name.
// Run: node shared/test/ui-files-focus.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { ACCENTS, FALLBACK } = require('../look.js');

const ROOT = path.join(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const WINDOWS = [
  { name: 'Direct', pages: 'mac/control-pages.css', control: 'mac/control.css' },
  { name: 'Multi-device', pages: 'mac/mesh/control-pages.css', control: 'mac/mesh/control.css' },
];
// The page's focus ring sits beside these surfaces: the card and the page behind it, the
// tab bar's tinted strip, and a control's own fill.
const SURFACES = ['card', 'content', 'tab-bar', 'control'];
// Every accent the window can carry: the swatches offered, the fallback, and custom ones at
// the ends (any #rrggbb is accepted), where a ring mixed from the accent is weakest.
const ACCENT_CHOICES = [...new Set([FALLBACK, ...ACCENTS, '#ffffff', '#000000', '#808080', '#ffff00'])];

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
function block(css, selector) {
  const m = new RegExp(`${selector}\\s*\\{([^{}]*)\\}`).exec(css);
  return m ? Object.fromEntries(declarations(m[1])) : {};
}
// :root of the window's control.css, light and dark.
function tokens(css) {
  const [dark, rest] = mediaBlock(css, 'prefers-color-scheme:\\s*dark');
  const light = block(rest, ':root');
  return { light, dark: { ...light, ...block(dark, ':root') } };
}
// :root.glass of shared/ui-glass.css, light and dark (Simple adds none of it).
function glassTokens(css) {
  const [dark, rest] = mediaBlock(css, 'prefers-color-scheme:\\s*dark');
  const light = block(rest, ':root\\.glass');
  return { light, dark: { ...light, ...block(dark, ':root\\.glass') } };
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
  const selectors = rules[0].selector.split(',').map((one) => one.trim());
  assert.ok(selectors.every((one) => one === '#page-files :focus-visible'), `the ring is Files-only: ${rules[0].selector}`);
  const shadow = /(?:^|;)\s*box-shadow\s*:\s*([^;]+)/.exec(rules[0].body);
  assert.ok(shadow, 'the Files focus rule draws a box-shadow ring');
  const layer = splitTop(shadow[1]).at(-1);
  const m = /^\s*0\s+0\s+0\s+(\d+(?:\.\d+)?)px\s+([\s\S]+)$/.exec(layer);
  assert.ok(m, `the ring is a spread with a colour: ${layer}`);
  return { spread: parseFloat(m[1]), colour: m[2].trim() };
}

// What the ring can sit on. In Glass the card and control are translucent over the window's
// gradient, so each is measured over the base and over the accent's glow at its strongest (the
// dark look lays a veil over that gradient, as its --backdrop does; without it the surface would
// be one the window never paints).
function backdrops(tok, glass) {
  const base = color(tok['--base'] || tok['--content']);
  if (!glass) return [base];
  const glow = { ...color(tok['--accent']), a: parseFloat(tok['--ga'] || '0') };
  const lit = over(glow, base);
  const veil = /linear-gradient\(\s*(rgba?\([^)]*\))/.exec(tok['--backdrop'] || '');
  const dark = veil ? color(veil[1]) : null;
  return [base, lit].map((c) => (dark ? over(dark, c) : c));
}
function surfaces(tok, backdrop, glass) {
  return {
    card: over(color(tok['--card']), backdrop),
    content: backdrop,
    // The tab bar is the kit's tinted strip in Simple (ui-look.css: --nav-hover); Glass repaints it
    // as a pane of glass over --control (ui-glass.css: `.glass .tab-bar`). Measure what it paints.
    'tab-bar': over(color(tok[glass ? '--control' : '--nav-hover']), backdrop),
    control: over(color(tok['--control']), backdrop),
  };
}

// With nothing connected a switch that needs a device is held: still focusable, but dimmed
// (mac/control.css .no-peer). If that dim is the element's own opacity, it fades the page's focus
// ring too. The ring is drawn only on a focused Files switch, so return the element opacity such a
// switch carries (1 when it is dimmed some other way, e.g. its track and knob), so the ring can be
// measured as it is actually composited. The cascade helpers are declared below; they are hoisted.
function heldOpacity(css) {
  const rules = heldRules(css, { path: 'files', disabled: false, checked: false, focused: true });
  return alpha(rules['element:opacity']?.value);
}

for (const window of WINDOWS) {
  test(`the Files focus ring is a positive 3 px and at least 3:1 on every surface, every accent, Glass and Simple, light and dark (${window.name})`, () => {
    const pages = read(window.pages);
    const base = tokens(read(window.control));
    const glass = glassTokens(read('shared/ui-glass.css'));
    const ring = focusRing(pages);
    // A held switch's dimming, if it is the element's own opacity, composites the ring too.
    const held = heldOpacity(read(window.control));
    // The ring has to be there: a rule with no spread draws nothing.
    assert.equal(ring.spread, 3, `the ring spreads ${ring.spread} px, not 3`);
    // It cannot be promised at 3:1 if it moves with the accent: one colour for every choice.
    assert.doesNotMatch(ring.colour, /--accent\b/, `the ring is mixed from the accent: ${ring.colour}`);
    for (const style of ['simple', 'glass']) {
      for (const [scheme, baseTok] of [['light', base.light], ['dark', base.dark]]) {
        const tok = { ...baseTok, ...(style === 'glass' ? glass[scheme] : {}) };
        const rings = new Set();
        for (const accent of ACCENT_CHOICES) {
          const all = { ...tok, '--accent': accent };
          const colour = color(resolve(ring.colour, all));
          rings.add(JSON.stringify(colour));
          for (const backdrop of backdrops(all, style === 'glass')) {
            for (const [name, surface] of Object.entries(surfaces(all, backdrop, style === 'glass'))) {
              const ratio = contrast(colour, surface);
              assert.ok(ratio >= 3, `${style} ${scheme} ${accent} ${name}: the focus ring is ${ratio.toFixed(2)}:1, under 3:1`);
              // The same ring on a held switch: the element opacity fades it before it is painted.
              const heldRatio = contrast({ ...colour, a: colour.a * held }, surface);
              assert.ok(heldRatio >= 3, `${style} ${scheme} ${accent} ${name}: a held switch (opacity ${held}) drops the focus ring to ${heldRatio.toFixed(2)}:1, under 3:1`);
            }
          }
        }
        assert.equal(rings.size, 1, `${style} ${scheme}: the ring changes with the accent`);
      }
    }
  });
}

// ---- held switches: the exact paint before the change, and one 45% dim on Files ----
// A held switch is dimmed by the element's own opacity (45%), as it was before e1df597d; the
// Files keyboard ring is drawn on that element (#page-files :focus-visible), so only a focused
// held switch on Files moves the dim to its track and knob, leaving the element opaque for the
// ring. .switch:disabled dims the element at 45% too, the same property, so a held switch is
// dimmed once (not 45% of 45%).

// Ids, then classes and pseudo-classes (:not() counts its argument); a pseudo-element (::after)
// does not add to it. An id outranks any number of classes, so the counts are compared in order.
function specificity(selector) {
  let ids = 0, classes = 0;
  for (const m of selector.replace(/::[a-z-]+/g, '').matchAll(/#([\w-]+)|\.([\w-]+)|:([\w-]+)(?:\(([^)]*)\))?/g)) {
    if (m[1]) ids++;
    else if (m[2]) classes++;
    else if (m[3] === 'not') { const inner = specificity(m[4] || ''); ids += inner.ids; classes += inner.classes; }
    else classes++;
  }
  return { ids, classes };
}
// Equal specificity keeps the later rule, so a tie counts as a win for the rule being read.
const beats = (a, b) => (a.ids !== b.ids ? a.ids > b.ids : a.classes >= b.classes);
// Would this selector match a switch in body.no-peer (unless peer is false), on the Files page, on
// another page, or in a free page's dir-card, in that state? :not(...) is read before the plain
// form it contains.
function matchesHeld(selector, { path, disabled, checked, focused, local = false, peer = true }) {
  if (!/(?:^|[\s>])\.switch(?![\w-])/.test(selector)) return false;
  if (selector.includes('.no-peer') && !peer) return false;
  if (selector.includes('.local-setting') && !selector.includes(':not(.local-setting)') && !local) return false;
  if (selector.includes(':not(.local-setting)') && local) return false;
  if (selector.includes('.dir-card') && path !== 'free') return false;
  if (selector.includes('#page-files') && path !== 'files') return false;
  if (selector.includes('.page:not(.free)') && path === 'free') return false;
  if (selector.includes('.page.free') && path !== 'free') return false;
  const notDisabled = selector.includes(':not(:disabled)');
  if (notDisabled ? disabled : selector.includes(':disabled') && !disabled) return false;
  const notChecked = selector.includes(':not(:checked)');
  if (notChecked ? checked : selector.includes(':checked') && !checked) return false;
  const notFocused = selector.includes(':not(:focus-visible)');
  if (notFocused ? focused : selector.includes(':focus-visible') && !focused) return false;
  return true;
}
// The declarations that win for that switch, by specificity then source order, per property:
// element:*, and after:* for its ::after.
function heldRules(css, state) {
  const win = {};
  for (const [, list, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const raw of list.split(',')) {
      const selector = raw.trim();
      if (!matchesHeld(selector, state)) continue;
      const part = selector.includes('::after') ? 'after' : 'element';
      for (const decl of body.split(';')) {
        const at = decl.indexOf(':');
        if (at < 0) continue;
        const prop = decl.slice(0, at).trim();
        const value = decl.slice(at + 1).trim();
        if (!prop || !value) continue;
        const key = `${part}:${prop}`;
        const w = specificity(selector);
        if (!win[key] || beats(w, win[key].w)) win[key] = { w, value, selector };
      }
    }
  }
  return win;
}
const alpha = (value) => {
  const pct = /(\d+(?:\.\d+)?)%/.exec(value || '');
  if (pct) return parseFloat(pct[1]) / 100;
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 1;
};

for (const window of WINDOWS) {
  test(`a held switch keeps its pre-change paint, and Files dims a focused one once (${window.name})`, () => {
    const css = read(window.control);
    for (const path of ['files', 'other', 'free']) {
      for (const disabled of [false, true]) {
        for (const checked of [false, true]) {
          for (const focused of [false, true]) {
            const rules = heldRules(css, { path, disabled, checked, focused });
            const where = `${path} ${disabled ? 'disabled' : 'held'} ${checked ? 'on' : 'off'}${focused ? ' focused' : ''}`;
            const element = alpha(rules['element:opacity']?.value);
            const knob = alpha(rules['after:opacity']?.value);
            const track = alpha(rules['element:background']?.value);
            assert.equal(rules['element:cursor']?.value, 'not-allowed', `${where}: the cursor is not not-allowed`);
            if (path === 'files' && focused) {
              // The ring is drawn on the element, so it stays opaque; the one 45% dim is on the
              // track and knob, and the held track stays.
              assert.equal(element, 1, `${where}: the element is at ${element}, so the focus ring fades`);
              assert.ok(Math.abs(knob - 0.45) < 1e-9, `${where}: the knob paints at ${(knob * 100).toFixed(0)}%, not 45%`);
              assert.ok(Math.abs(track - 0.45) < 1e-9, `${where}: the track paints at ${(track * 100).toFixed(0)}%, not 45%`);
              assert.match(rules['element:background']?.selector || '', /\.no-peer/, `${where}: the track is not the held one`);
            } else {
              // Exactly what f17c5f85 painted: one 45% element dim, a full track and a full knob.
              assert.ok(Math.abs(element - 0.45) < 1e-9, `${where}: the element paints at ${element}, not 45%`);
              assert.equal(knob, 1, `${where}: the knob is dimmed with the element (${knob})`);
              assert.equal(track, 1, `${where}: the track is dimmed with the element (${track})`);
              assert.equal(rules['element:background']?.value, checked ? 'var(--faint)' : 'var(--track-off)', `${where}: the track is not the pre-change one`);
            }
          }
        }
      }
    }
  });
}

// ---- held switches: the track snaps, so neither focus nor blur flashes ----
// A focused held Files switch snaps its element opacity from 45% to 1 while its track moves to a
// 45% mix. If the track keeps `.switch`'s background-color transition, it animates from the
// undimmed paint and the switch flashes bright for the first frames; on blur the same transition
// runs back. A held switch cannot toggle while no peer, so its track needs no transition at all.
// The rule is scoped to the held switch, not to :focus-visible, so the blur edge snaps too, and it
// must not reach a local switch, another page, the free dir card, a connected page, or the knob.

for (const window of WINDOWS) {
  test(`only a held Files switch drops its track transition, on focus and on blur (${window.name})`, () => {
    const css = read(window.control);
    const rules = (state) => heldRules(css, { path: 'files', disabled: false, checked: false, focused: false, ...state });
    for (const focused of [false, true]) {
      for (const checked of [false, true]) {
        for (const disabled of [false, true]) {
          const where = `files held ${checked ? 'on' : 'off'} ${disabled ? 'disabled ' : ''}${focused ? 'focused' : 'unfocused'}`;
          assert.equal(rules({ focused, checked, disabled })['element:transition']?.value, 'none', `${where}: the track still transitions`);
        }
      }
    }
    // Everything else keeps its transition: a local switch, another page, the free dir card and a
    // Files switch while something is connected (no .no-peer).
    for (const [where, state] of [
      ['local switch', { local: true }],
      ['other page', { path: 'other' }],
      ['free dir card', { path: 'free' }],
      ['connected Files switch', { peer: false }],
    ]) {
      const t = rules(state)['element:transition']?.value || '';
      assert.match(t, /background-color/, `${where}: the track transition is ${JSON.stringify(t)}`);
    }
    // The knob keeps its own transform transition; the new rule stops at the element.
    assert.match(rules({ focused: true })['after:transition']?.value || '', /transform/, 'the knob transition is dropped');
  });
}
