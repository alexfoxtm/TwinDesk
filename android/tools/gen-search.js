// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Writes android/app/src/main/java/com/twindesk/android/SearchIndex.kt from shared/search-index.js:
// Search's entries for this app (with their pages as MainActivity's Tab names) and its words, so the
// phone finds what the computers find. Run: node android/tools/gen-search.js
// (shared/test/search.js checks it's up to date)
'use strict';

const fs = require('fs');
const path = require('path');
const S = require('../../shared/search-index.js');

const OUT = path.join(__dirname, '..', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'SearchIndex.kt');
const q = (s) => JSON.stringify(String(s)).replace(/\$/g, '\\$');
const set = (a) => `setOf(${a.map(q).join(', ')})`;

// Every setting on the phone's pages: the cards' titles and their rows' names, found in the app's
// own code. Each page's composable (MainActivity's `Tab.X -> XPage(...)`) and the composables it
// calls, and theirs, are followed, so a row is listed under the page it shows on (the first, if
// more than one), except Screen and Messages, which PeerPage also shows on Overview. A name with a
// {placeholder} (a device's, an app's) isn't a setting to look for. Overview and Connection both
// render OverviewPage, and Overview is walked first, so the names below are skipped there and filed
// on Connection. An untitled MacCard, or one whose first argument is not a tr("...") literal, clears
// the current group.
const SRC = path.join(__dirname, '..', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android');
// Composables that render only on Connection (pairing, nearby computers, the Android section, the
// Doctor and its details).
const CONNECTION_ONLY = new Set(['NearbyComputers', 'PairComputer', 'AndroidSection', 'ConnectionDoctorCard', 'ConnectionDoctorDetails', 'ConnectionFeatureRows']);
// Connection-only labels inline on OverviewPage or in a composable General shares, each with the
// composable and the call that render it. The same text elsewhere does not stand in for a renamed one.
const CONNECTION_LABELS = new Map([
  ['Switch to', ['OverviewPage', 'MacCard']],
  ['USB cable only', ['OverviewPage', 'SwitchRow']],
  ['TwinDesk Network', ['EmbeddedNetworkCard', 'MacCard']],
  ['Bluetooth with computers', ['BleSwitch', 'SwitchRow']],
]);
// PeerPage is not a Tab.X -> Page() target: a connected phone's card offers these rows on Overview
// too. The Doctor walk files them on Connection.
const ALSO_ON = [['Screen', 'Overview', 'PeerPage', 'row'], ['Messages', 'Overview', 'PeerPage', 'row']];

// The index of the last character of the string literal at i ("…", """…""", or Kotlin 2's $$"…"
// whose templates need that many dollars). A ${…} template is stepped over whole, with any tokens
// inside it. An unterminated "…" ends at its line, an unterminated """…""" at the end of the code.
function skipString(code, i) {
  const raw = code.startsWith('"""', i);
  let need = 0;
  for (let k = i - 1; code[k] === '$'; k--) need++;
  if (need < 2) need = 1;
  for (let j = i + (raw ? 3 : 1); j < code.length; j++) {
    const c = code[j];
    if (c === '$') {
      let run = 1;
      while (code[j + run] === '$') run++;
      if (run >= need && code[j + run] === '{') j = skipBlock(code, j + run);
      else j += run - 1;
    } else if (raw) {
      if (code.startsWith('"""', j)) {
        while (code[j + 3] === '"') j++;
        return j + 2;
      }
    } else if (c === '\\') j++;
    else if (c === '"') return j;
    else if (c === '\n') return j - 1;
  }
  return code.length - 1;
}

// A char literal at i ('a', '"', '\'', 'A'): the index of its closing quote, or i when it is not one.
function skipChar(code, i) {
  const end = code[i + 1] !== '\\' ? i + 2 : i + (code[i + 2] === 'u' ? 7 : 3);
  return code[end] === "'" ? end : i;
}

// A block comment at i, nested ones included: the index of its last character.
function skipComment(code, i) {
  let depth = 0;
  for (let j = i; j < code.length; j++) {
    if (code.startsWith('/*', j)) { depth++; j++; } else if (code.startsWith('*/', j)) { j++; if (!--depth) return j; }
  }
  return code.length - 1;
}

// The last index of the token at i that can hold braces, quotes or comment markers (a string, a char,
// a `backtick name` or a comment), or i when no such token starts there.
function skipToken(code, i) {
  const c = code[i];
  if (c === '"') return skipString(code, i);
  if (c === "'") return skipChar(code, i);
  if (c === '`') {
    const end = code.indexOf('`', i + 1);
    return end < 0 || code.slice(i, end).includes('\n') ? i : end;
  }
  if (c === '/' && code[i + 1] === '/') {
    const end = code.indexOf('\n', i);
    return end < 0 ? code.length - 1 : end - 1;
  }
  if (c === '/' && code[i + 1] === '*') return skipComment(code, i);
  return i;
}

// The } that closes the { at i, past the tokens between them.
function skipBlock(code, i) {
  let depth = 0;
  for (let j = i; j < code.length; j++) {
    const end = skipToken(code, j);
    if (end > j) j = end;
    else if (code[j] === '{') depth++;
    else if (code[j] === '}' && !--depth) return j;
  }
  return code.length - 1;
}

// code with its comments (blank: true) or all its tokens blanked out, line breaks kept, at the same offsets.
function blankOut(code, all) {
  let out = '';
  for (let i = 0; i < code.length; i++) {
    const end = skipToken(code, i);
    const text = code.slice(i, end + 1);
    out += end > i && (all || code[i] === '/') ? text.replace(/[^\n]/g, ' ') : text;
    i = end;
  }
  return out;
}

// Whether a function calls `call(tr("label"), …)` as code, with that tr() as the whole first argument.
// The call is found in fn.view (every token blanked), the literal and the blanks between in fn.code
// (comments already blanked there, strings kept).
function renders(fn, call, label) {
  if (!fn) return false;
  const { code, view } = fn;
  const word = JSON.stringify(label);
  const blank = (k) => { while (k < code.length && /\s/.test(code[k])) k++; return k; };
  const re = new RegExp('\\b' + call + '\\s*\\(', 'g');
  for (let m; (m = re.exec(view));) {
    let k = blank(m.index + m[0].length);
    if (!view.startsWith('tr', k) || /\w/.test(view[k + 2] || '')) continue;
    k = blank(k + 2);
    if (view[k] !== '(') continue;
    k = blank(k + 1);
    if (!code.startsWith(word, k) || skipString(code, k) !== k + word.length - 1) continue;
    k = blank(k + word.length);
    if (view[k] !== ')') continue;
    k = blank(k + 1);
    if (view[k] === ',' || view[k] === ')') return true;
  }
  return false;
}

// Kotlin's functions: each one's body as code and as view (tokens blanked), matched on the view.
function functions(code, view) {
  const out = {};
  const re = /\bfun\s+(?:[A-Za-z_.<>]+\.)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  let m;
  while ((m = re.exec(view))) {
    let i = m.index + m[0].length;
    let depth = 1; // the parameter list
    for (; i < view.length && depth; i++) {
      if (view[i] === '(') depth++;
      else if (view[i] === ')') depth--;
    }
    while (i < view.length && view[i] !== '{' && view[i] !== '=' && view[i] !== '\n') i++;
    if (view[i] !== '{') continue;
    const start = i;
    depth = 0;
    for (; i < view.length; i++) {
      if (view[i] === '{') depth++;
      else if (view[i] === '}' && !--depth) break;
    }
    if (!out[m[1]]) out[m[1]] = { code: code.slice(start, i + 1), view: view.slice(start, i + 1) };
  }
  return out;
}

// The tr("...") literal at i, or null when the first argument is not one.
function trArg(body, i) {
  while (i < body.length && (body[i] === ' ' || body[i] === '\n' || body[i] === '\r' || body[i] === '\t')) i++;
  if (!body.startsWith('tr("', i)) return null;
  let s = '';
  for (let j = i + 4; j < body.length; j++) {
    if (body[j] === '\\') { s += body[j] + (body[++j] || ''); continue; }
    if (body[j] === '"') return JSON.parse('"' + s + '"');
    s += body[j];
  }
  return null;
}

function settings(already) {
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.kt') && f !== 'SearchIndex.kt').sort();
  const code = blankOut(files.map((f) => fs.readFileSync(path.join(SRC, f), 'utf8')).join('\n'), false);
  const view = blankOut(code, true);
  const fns = functions(code, view);
  for (const name of CONNECTION_ONLY) if (!fns[name]) throw new Error(`gen-search: ${name} is not in the Android sources`);
  for (const [label, [owner, call]] of CONNECTION_LABELS) if (!renders(fns[owner], call, label)) throw new Error(`gen-search: ${label} is not a ${call} in ${owner}`);
  for (const [label, , owner, call] of ALSO_ON) if (!renders(fns[owner], call, label)) throw new Error(`gen-search: ${label} is not a ${call} in ${owner}`);
  const roots = [...view.matchAll(/Tab\.([A-Za-z]+)\s*->\s*([A-Z][A-Za-z0-9]*)\(/g)].map((m) => [m[1], m[2]]);
  const seen = new Set(already);
  const out = [];
  const add = (t, page, card) => {
    if (t.includes('{') || t.length > 80 || seen.has(t)) return;
    if (page === 'Overview' && CONNECTION_LABELS.has(t)) return;
    seen.add(t);
    out.push({ t, page, card });
  };
  for (const [page, root] of roots) {
    const visited = new Set();
    const queue = [root];
    while (queue.length) {
      const f = queue.shift();
      if (visited.has(f) || !fns[f]) continue;
      visited.add(f);
      if (page === 'Overview' && CONNECTION_ONLY.has(f)) continue;
      const { code: body, view: shape } = fns[f];
      let card = '';
      const re = /\b(MacCard|SwitchRow|MacRow)\s*(\(|\{)/g;
      let m;
      while ((m = re.exec(shape))) {
        if (m[2] === '{') { if (m[1] === 'MacCard') card = ''; continue; }
        const title = trArg(body, m.index + m[0].length);
        if (m[1] === 'MacCard') { card = title === null ? '' : title; if (title !== null) add(title, page, ''); }
        else if (title !== null) add(title, page, card);
      }
      for (const c of shape.matchAll(/\b([A-Z][A-Za-z0-9]*)\(/g)) if (fns[c[1]] && !visited.has(c[1])) queue.push(c[1]);
    }
  }
  for (const [t, page] of ALSO_ON) if (!out.some((e) => e.t === t && e.page === page)) out.push({ t, page, card: '' });
  return out;
}

function make() {
  const L = [];
  L.push('// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.');
  L.push('// Generated by android/tools/gen-search.js from shared/search-index.js: don’t edit.');
  L.push('// Search’s entries (what each is called, the words people use for it, its page, which way it goes) and words.');
  L.push('package com.twindesk.android');
  L.push('');
  L.push('object SearchIndex {');
  L.push('    class Entry(val en: String, val title: () -> String, val k: String, val page: String, val dir: String)');
  L.push('');
  L.push('    val ENTRIES = listOf(');
  for (const e of S.forApp('android')) L.push(`        Entry(${q(e.t)}, { tr(${q(e.t)}) }, ${q(e.k)}, ${q(e.id)}, ${q(e.dir || '')}),`);
  L.push('    )');
  L.push('');
  L.push('    // Each setting on the pages (found in the app’s own code), after the entries above.');
  L.push('    val SETTINGS = listOf(');
  for (const e of settings(S.forApp('android').map((x) => x.t))) L.push(`        Entry(${q(e.t)}, { tr(${q(e.t)}) }, ${q(e.card)}, ${q(e.page)}, ""),`);
  L.push('    )');
  L.push('');
  const syn = Object.entries(S.SYN);
  L.push('    val SYN = mapOf(');
  for (let i = 0; i < syn.length; i += 6) L.push('        ' + syn.slice(i, i + 6).map(([a, b]) => `${q(a)} to ${q(b)}`).join(', ') + ',');
  L.push('    )');
  L.push(`    val STOP = ${set(S.STOP)}`);
  L.push(`    val TO = ${set(S.TO)}`);
  L.push(`    val LIGHT = ${set(S.LIGHT)}`);
  L.push('}');
  return L.join('\n') + '\n';
}

if (require.main === module) fs.writeFileSync(OUT, make());
module.exports = { make, OUT };
