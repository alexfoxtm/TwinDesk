// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The design scale holds: the spacing, corner radius and font size values that are not on the scale
// in DESIGN.md may only go down, per stylesheet and per kind. The scale is read from DESIGN.md (its
// "tokens" block), the counts we started from are in shared/test/design-tokens-baseline.json, and a
// stylesheet that is not in that file must have none. The Mac windows load the tokens themselves
// from shared/ui-tokens.css.
// Run with: node shared/test/design-tokens.js
//   --list [file]   print every value that is off the scale, with its line
//   --update        write lower counts to the baseline after a clean-up; it never raises one
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const BASELINE = path.join(__dirname, 'design-tokens-baseline.json');
// The Android folder is the screen viewer and the remote that TwinDesk Web serves too.
const DIRS = ['mac', 'shared', 'web', 'android/app/src/main/assets'];
const SKIP = new Set(['node_modules', 'dist', 'vendor']);
const KINDS = ['space', 'radius', 'font'];

// Which kind of value a property holds. Custom properties count by their name, so an off-scale
// number cannot move into one (--row-pad, --r-card, --text-title-1, --title-size, --base).
const PROPERTY = {
  space: /^(?:(?:scroll-)?(?:margin|padding)(?:-[a-z-]+)?|(?:row-|column-|grid-)?gap|--(?:[a-z-]+-)?(?:space|gap|pad|gutter)(?:-[a-z0-9-]+)?)$/,
  radius: /^(?:border-(?:[a-z]+-[a-z]+-)?radius|--(?:r|radius)-[a-z0-9-]+)$/,
  font: /^(?:font|font-size|--text-[a-z0-9-]+|--[a-z]+-size|--base)$/,
};

// The scale: lines of "<system>.<kind> <numbers>" in the ```tokens block of DESIGN.md.
function scale(doc) {
  const block = /```tokens\n([\s\S]*?)```/.exec(doc);
  assert.ok(block, 'DESIGN.md has its ```tokens block');
  const out = {};
  for (const line of block[1].trim().split('\n')) {
    const m = /^(mac|material)\.(space|radius|font)((?: \d+)+)$/.exec(line.trim());
    assert.ok(m, `DESIGN.md tokens block: cannot read "${line}"`);
    (out[m[1]] = out[m[1]] || {})[m[2]] = new Set(m[3].trim().split(' ').map(Number));
  }
  for (const system of ['mac', 'material']) for (const kind of KINDS) assert.ok(out[system] && out[system][kind], `DESIGN.md tokens block: no ${system}.${kind}`);
  return out;
}

const systemOf = (rel) => (/^(?:web|android)\//.test(rel) ? 'material' : 'mac');

// Every off-scale length in one stylesheet: { kind, line, text }. 0 and 1px (a hairline) are always
// allowed, em and % follow the text and the box, and a line that says why in an "optical:" comment
// is left out (DESIGN.md, Optical exceptions).
function offScale(css, allowed) {
  const optical = new Set();
  css.split('\n').forEach((line, i) => { if (/\/\*\s*optical:\s*(?:(?!\*\/).)*?[a-z]{2,}\s+(?:(?!\*\/).)*?[a-z]{2,}/i.test(line)) optical.add(i + 1); });
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const out = [];
  for (const m of plain.matchAll(/(?<=[{;]\s*)(-{0,2}[a-z][a-z0-9-]*)\s*:\s*([^;{}]+)(?=[;}])/gi)) {
    const kind = KINDS.find((k) => PROPERTY[k].test(m[1].toLowerCase()));
    if (!kind) continue;
    // In the font shorthand only the first length is the size; the line height follows it.
    const value = m[1].toLowerCase() === 'font' ? m[2].split('/')[0] : m[2];
    for (const n of value.matchAll(/(?<![\w.#-])[-+]?(\d*\.?\d+)(px|rem|pt)\b/gi)) {
      const px = Number(n[1]) * (n[2].toLowerCase() === 'rem' ? 16 : 1);
      if (n[2].toLowerCase() !== 'pt' && (px <= 1 || allowed[kind].has(px))) continue;
      const line = plain.slice(0, m.index).split('\n').length;
      if (!optical.has(line)) out.push({ kind, line, text: `${m[1]}: ${m[2].trim().replace(/\s+/g, ' ')}`, value: n[0] });
    }
  }
  return out;
}

function stylesheets(dir) {
  const out = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) { if (!SKIP.has(entry.name)) out.push(...stylesheets(rel)); }
    else if (entry.isFile() && entry.name.endsWith('.css')) out.push(rel);
  }
  return out;
}

// What is wrong with these counts against the baseline, as messages for a person.
function compare(now, base) {
  const worse = [];
  const better = [];
  for (const rel of Object.keys({ ...base, ...now }).sort()) {
    for (const kind of KINDS) {
      const was = (base[rel] && base[rel][kind]) || 0;
      const is = (now[rel] && now[rel][kind]) || 0;
      if (is > was) worse.push(`${rel}: ${is} off-scale ${kind} value${is === 1 ? '' : 's'}, the baseline allows ${was}`);
      if (is < was) better.push(`${rel}: ${kind} ${was} -> ${is}`);
    }
  }
  return { worse, better };
}

// The reader and the comparison themselves.
{
  const allowed = { space: new Set([8, 12]), radius: new Set([6]), font: new Set([13]) };
  const found = (css) => offScale(css, allowed).map((x) => `${x.kind} ${x.value} ${x.line}`);
  assert.deepEqual(found('a { margin: 0 8px 7px; }\nb { gap: 9px; row-gap: 12px }'), ['space 7px 1', 'space 9px 2']);
  assert.deepEqual(found('a { margin: -8px; padding: 1px -7px; }'), ['space -7px 1'], 'a negative value is on the scale by its size');
  assert.deepEqual(found('a { border-radius: 5px; border-top-left-radius: 6px; border: 3px solid; }'), ['radius 5px 1'], 'a border width is not a radius');
  assert.deepEqual(found('a { font: 600 14px/19px sans-serif; } b { font-size: 1rem; line-height: 17px; }'), ['font 14px 1', 'font 1rem 1']);
  assert.deepEqual(found('a { width: 7px; height: 9px; inset: 5px; font-size: 1.2em; padding: 5% var(--x-5px); }'), [], 'sizes, positions, em and % are not on this scale');
  assert.deepEqual(found(':root { --r-card: 5px; --row-pad: 7px 8px; --title-size: 14px; --text: #111; --au-top-h: 51px; }'), ['radius 5px 1', 'space 7px 1', 'font 14px 1']);
  assert.deepEqual(found('/* margin: 7px; */\na { margin: 7px; } /* optical: the glyph sits low */\na { margin: 7px; }'), ['space 7px 3']);
  assert.deepEqual(found('@media (max-width: 7px) { a { padding: calc(8px + 5px); } }'), ['space 5px 1']);
  assert.deepEqual(found('a { margin: 7px; } /* optical: . */\na { PADDING: 7PX; }'), ['space 7px 1', 'space 7PX 2'], 'a reason is words, and capitals do not hide a value');
  const base = { 'a.css': { space: 2 } };
  assert.deepEqual(compare({ 'a.css': { space: 2 } }, base), { worse: [], better: [] });
  assert.equal(compare({ 'a.css': { space: 1, font: 1 } }, base).worse.length, 1, 'one kind cannot pay for another');
  assert.equal(compare({ 'a.css': { space: 2 }, 'new.css': { radius: 1 } }, base).worse.length, 1, 'a new stylesheet starts at none');
  assert.equal(compare({}, base).better.length, 1);
}

const tokens = scale(fs.readFileSync(path.join(ROOT, 'DESIGN.md'), 'utf8'));
const files = DIRS.flatMap(stylesheets);
assert.ok(files.length > 30, `the walk found the stylesheets (${files.length})`);

// The Mac tokens: shared/ui-tokens.css has every step of the scale under its own name, every Mac
// window with a stylesheet loads it first, and no stylesheet asks for a token that is not there.
{
  const TOKENS = 'shared/ui-tokens.css';
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const css = read(TOKENS).replace(/\/\*[\s\S]*?\*\//g, '');
  const have = Object.fromEntries([...css.matchAll(/(--[a-z0-9-]+):\s*(\d+)px/g)].map((m) => [m[1], Number(m[2])]));
  for (const px of tokens.mac.space) assert.equal(have[`--space-${px}`], px, `${TOKENS}: --space-${px}`);
  const named = (prefix) => new Set(Object.keys(have).filter((k) => k.startsWith(prefix)).map((k) => have[k]));
  assert.deepEqual(named('--text-'), tokens.mac.font, `${TOKENS}: the type styles are the type scale`);
  assert.deepEqual(named('--r-'), tokens.mac.radius, `${TOKENS}: the radii are the radius scale`);

  const pages = ['mac', 'mac/mesh', 'shared'].flatMap((dir) => fs.readdirSync(path.join(ROOT, dir)).filter((n) => n.endsWith('.html')).map((n) => `${dir}/${n}`));
  let windows = 0;
  for (const rel of pages) {
    const first = /<link rel="stylesheet" href="([^"]+)"/.exec(read(rel));
    if (!first) continue;
    windows += 1;
    assert.ok(/(?:^|\/)ui-tokens\.css$/.test(first[1]), `${rel}: loads ${TOKENS} before its other stylesheets (first is ${first[1]})`);
  }
  assert.ok(windows >= 10, `the Mac windows were found (${windows})`);

  for (const rel of files.filter((f) => systemOf(f) === 'mac')) {
    for (const [, name] of read(rel).matchAll(/var\((--(?:space|text|r)-[a-z0-9-]+)/g)) assert.ok(name in have, `${rel}: ${name} is not in ${TOKENS}`);
  }
}

// A misspelt name drops the whole declaration without a word: every var(--x) without a fallback is
// declared by a stylesheet of the same pages, or set by their scripts or HTML.
{
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const group = (rel) => (systemOf(rel) === 'mac' ? 'mac' : path.dirname(rel));
  const known = {};
  for (const rel of files) for (const [, name] of read(rel).matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)) (known[group(rel)] = known[group(rel)] || new Set()).add(name);
  const scripts = { mac: ['mac', 'mac/mesh', 'shared'] };
  for (const g of new Set(files.map(group))) {
    for (const dir of scripts[g] || [g]) {
      for (const n of fs.readdirSync(path.join(ROOT, dir)).filter((f) => /\.(?:js|html)$/.test(f))) {
        for (const [, name] of read(`${dir}/${n}`).matchAll(/(?<!var\()['"`; {](--[a-z][\w-]*)['"]?\s*[:,]/g)) (known[g] = known[g] || new Set()).add(name);
      }
    }
  }
  const missing = [];
  for (const rel of files) for (const [, name] of read(rel).matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) if (!(known[group(rel)] || new Set()).has(name)) missing.push(`${rel}: ${name}`);
  assert.deepEqual([...new Set(missing)], [], 'every var() without a fallback has a declared name');
}

const now = {};
const list = {};
for (const rel of files) {
  list[rel] = offScale(fs.readFileSync(path.join(ROOT, rel), 'utf8'), tokens[systemOf(rel)]);
  if (list[rel].length) now[rel] = Object.fromEntries(KINDS.map((k) => [k, list[rel].filter((x) => x.kind === k).length]));
}

if (process.argv[2] === '--list') {
  for (const rel of files) if (!process.argv[3] || rel === process.argv[3]) for (const x of list[rel]) console.log(`${rel}:${x.line}: ${x.value} in ${x.text}`);
  process.exit(0);
}

const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
const { worse, better } = compare(now, base);
assert.equal(worse.length, 0, `new values off the design scale:\n  ${worse.join('\n  ')}\n`
  + 'Use a value from the tokens in DESIGN.md. To see them: node shared/test/design-tokens.js --list <file>\n'
  + 'A real optical exception says why in an "/* optical: ... */" comment on its line. Do not raise the baseline.');
if (better.length && process.argv[2] === '--update') {
  const sorted = Object.fromEntries(Object.keys(now).sort().map((k) => [k, now[k]]));
  fs.writeFileSync(BASELINE, `{\n${Object.entries(sorted).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
  console.log(`design-tokens: baseline lowered\n  ${better.join('\n  ')}`);
} else {
  assert.equal(better.length, 0, `fewer off-scale values than the baseline, so record it:\n  ${better.join('\n  ')}\n`
    + 'Run: node shared/test/design-tokens.js --update');
}
const total = Object.values(now).reduce((n, c) => n + KINDS.reduce((a, k) => a + c[k], 0), 0);
console.log(`design-tokens: ok (${files.length} stylesheets, ${total} values still off the scale, none new)`);
