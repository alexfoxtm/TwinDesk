// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac app's translations: every English text a Mac source passes to tr('…') has an entry in
// shared/lang/en.js and in every shared/lang/<language>.js, with the same {placeholders}.
// `node shared/test/mac-i18n.js --keys` prints the keys (for a new catalog).
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const I18n = require('../i18n');

const ROOT = path.join(__dirname, '../..');
const MAC = path.join(ROOT, 'mac');
const LANG = path.join(ROOT, 'shared/lang');

function jsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['node_modules', 'dist', 'build', 'out'].includes(e.name)) continue; // installed and built copies, not source
      out.push(...jsFiles(p));
    } else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

function keys() {
  const found = new Set();
  for (const f of jsFiles(MAC)) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\btr\(\s*'((?:[^'\\]|\\.)*)'/g)) found.add(m[1].replace(/\\(.)/g, '$1'));
  }
  return [...found].sort();
}

if (process.argv.includes('--keys')) {
  console.log(JSON.stringify(keys(), null, 1));
  return;
}

const wanted = keys();
assert.ok(wanted.length > 100, 'the Mac wraps its text in tr()');
const placeholders = (s) => (s.match(/\{\w+\}/g) || []).sort();
const catalogs = I18n.LANGUAGES;
for (const lang of catalogs) assert.ok(fs.existsSync(path.join(LANG, `${lang}.js`)), `the ${lang} catalog exists`);
for (const lang of catalogs) {
  const catalog = require(path.join(LANG, `${lang}.js`));
  assert.deepStrictEqual(wanted.filter((k) => !(k in catalog)), [], `every Mac text has ${lang}`);
  for (const k of wanted) {
    assert.ok(typeof catalog[k] === 'string' && catalog[k].trim(), `a ${lang} translation for ${k}`);
    assert.deepStrictEqual(placeholders(catalog[k]), placeholders(k), `${lang} placeholders for ${k}`);
  }
}
