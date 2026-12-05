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

// Kotlin identifier characters are letters, decimal digits and _. NAME_START is a lookbehind: a name
// matched after it is not the tail of a longer one.
const NAME_CHAR = /[\p{L}\p{Nd}_]/u;
const NAME_START = '(?<![\\p{L}\\p{Nd}_])';
// Kotlin's hard keywords. A `backtick name` spelled like one is a name, not the keyword.
const KEYWORDS = new Set('as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while'.split(' '));
const ESCAPES = { t: '\t', b: '\b', n: '\n', r: '\r', "'": "'", '"': '"', '\\': '\\', $: '$' };
const isBreak = (c) => c === '\n' || c === '\r';
// Words whose @label names a label, not a call: return@row, this@row.
const JUMPS = new Set(['return', 'break', 'continue', 'this', 'super']);

// The index of the last character of the string literal at i ("…", """…""", or Kotlin 2's $$"…"
// whose templates need that many dollars). A template is stepped over whole: ${…} with any tokens
// inside it, and $`name`. An unterminated "…" ends at its line, an unterminated """…""" at the end.
function skipString(code, i) {
  const raw = code.startsWith('"""', i);
  const need = dollars(code, i);
  for (let j = i + (raw ? 3 : 1); j < code.length; j++) {
    const c = code[j];
    if (c === '$') {
      let run = 1;
      while (code[j + run] === '$') run++;
      j += run - 1;
      if (run < need) continue;
      if (code[j + 1] === '{') j = skipBlock(code, j + 1);
      else if (code[j + 1] === '`') j = skipName(code, j + 1);
    } else if (raw) {
      if (code.startsWith('"""', j)) {
        while (code[j + 3] === '"') j++;
        return j + 2;
      }
    } else if (c === '\\') j++;
    else if (c === '"') return j;
    else if (isBreak(c)) return j - 1;
  }
  return code.length - 1;
}

// How many dollars a template needs in the string literal at i: as many as its $$ prefix has, else one.
function dollars(code, i) {
  let n = 0;
  for (let k = i - 1; code[k] === '$'; k--) n++;
  return n < 2 ? 1 : n;
}

// A char literal at i ('a', '"', '\'', 'A'): the index of its closing quote, or i when it is not one.
function skipChar(code, i) {
  const end = code[i + 1] !== '\\' ? i + 2 : i + (code[i + 2] === 'u' ? 7 : 3);
  return code[end] === "'" ? end : i;
}

// A `backtick name` at i: the index of its closing backtick, or i when none closes it on its line.
function skipName(code, i) {
  for (let j = i + 1; j < code.length && !isBreak(code[j]); j++) if (code[j] === '`') return j > i + 1 ? j : i;
  return i;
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
// a `backtick name` or a comment), or i when no such token starts there. A line comment ends before
// a CR or an LF.
function skipToken(code, i) {
  const c = code[i];
  if (c === '"') return skipString(code, i);
  if (c === "'") return skipChar(code, i);
  if (c === '`') return skipName(code, i);
  if (c === '/' && code[i + 1] === '/') {
    let j = i + 1;
    while (j + 1 < code.length && !isBreak(code[j + 1])) j++;
    return j;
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

// The code as the scans below read it, at the same offsets. Comments are blanks, their line breaks
// too, in both forms. In the view, a string or char keeps only its opening quote, so it still reads as
// one token, and a `backtick name` reads as the bare name where it starts (return@`row` stays a
// label), or as ___ when it is not a plain name or is spelled like a keyword.
function blankOut(code, view) {
  let out = '';
  for (let i = 0; i < code.length; i++) {
    const end = skipToken(code, i);
    if (end === i) { out += code[i]; continue; }
    const text = code.slice(i, end + 1);
    if (code[i] === '/') out += ' '.repeat(text.length);
    else if (!view) out += text;
    else if (code[i] === '`') {
      const name = text.slice(1, -1);
      out += (/^[\p{L}_][\p{L}\p{Nd}_]*$/u.test(name) && !KEYWORDS.has(name) ? name : '_'.repeat(name.length)) + '  ';
    } else out += code[i] + text.slice(1).replace(/[^\r\n]/g, ' ');
    i = end;
  }
  return out;
}

// Whether the { at i in a view opens a when's entries: when { or when (subject) {.
function opensWhen(view, i) {
  let k = i - 1;
  while (k >= 0 && /\s/.test(view[k])) k--;
  if (view[k] === ')') {
    for (let depth = 0; k >= 0; k--) {
      if (view[k] === ')') depth++;
      else if (view[k] === '(' && !--depth) break;
    }
    k--;
    while (k >= 0 && /\s/.test(view[k])) k--;
  }
  return k >= 3 && view.slice(k - 3, k + 1) === 'when' && !NAME_CHAR.test(view[k - 4] || '');
}

// Whether a line break at offset at in a view ends the expression there: at statement level (inside
// { } or none) and in a when entry's body, but not inside ( ), [ ] or a when entry's condition, where
// Kotlin reads on. An entry's body ends at a ; or at a line break after it starts.
function statementLevel(view, at) {
  const open = []; // '(', '[', '{', or a when's entries as { body, started }
  for (let i = 0; i < at; i++) {
    const c = view[i];
    const top = open[open.length - 1];
    if (typeof top === 'object' && top.body && !/\s/.test(c)) top.started = true;
    if (c === '(' || c === '[') open.push(c);
    else if (c === '{') open.push(opensWhen(view, i) ? { body: false, started: false } : '{');
    else if (c === ')' || c === ']' || c === '}') open.pop();
    else if (typeof top !== 'object') continue;
    else if (c === '-' && view[i + 1] === '>') { top.body = true; top.started = false; i++; }
    else if (c === ';' || (isBreak(c) && top.started)) top.body = false;
  }
  const last = open[open.length - 1];
  return !last || last === '{' || (typeof last === 'object' && last.body);
}

// Whether the name at offset at in a view can be called there: not an annotation (@Name), not a label
// after return, break, continue, this or super, not a callable reference (::Name). A label in front,
// label@Name(), still calls it.
function callee(view, at) {
  const before = view.slice(Math.max(0, at - 200), at);
  const label = /(?:^|[^\p{L}\p{Nd}_])([\p{L}\p{Nd}_]*)@$/u.exec(before);
  if (label) return label[1] !== '' && !JUMPS.has(label[1]);
  return !/::\s*$/.test(before);
}

// The matches of re in a view that are calls (re's match ends at the call's ( or {): the name can be
// called there, and no line break that ends the expression parts it from its ( or {.
function* callsIn(view, re) {
  for (const m of view.matchAll(re)) if (callee(view, m.index) && !(/[\r\n]/.test(m[0]) && statementLevel(view, m.index))) yield m;
}

// The ) that closes the ( at i in a view.
function closing(view, i) {
  let depth = 0;
  for (let j = i; j < view.length; j++) {
    if (view[j] === '(') depth++;
    else if (view[j] === ')' && !--depth) return j;
  }
  return view.length - 1;
}

// The text of the "…" literal at i, decoded as Kotlin does, or null when it is not a plain literal
// (raw, unterminated, or with a template).
function literal(code, i) {
  if (code[i] !== '"' || code.startsWith('"""', i)) return null;
  const need = dollars(code, i);
  const end = skipString(code, i);
  if (end === i || code[end] !== '"') return null;
  let s = '';
  for (let j = i + 1; j < end; j++) {
    const c = code[j];
    if (c === '$') {
      let run = 1;
      while (code[j + run] === '$') run++;
      const next = j + run;
      if (run >= need && (code[next] === '{' || (code[next] === '`' && skipName(code, next) > next) || /^[\p{L}_]/u.test(code.slice(next, next + 2)))) return null;
      s += '$'.repeat(run);
      j += run - 1;
    } else if (c !== '\\') s += c;
    else if (code[j + 1] === 'u' && /^[0-9a-fA-F]{4}$/.test(code.slice(j + 2, j + 6))) {
      s += String.fromCharCode(parseInt(code.slice(j + 2, j + 6), 16));
      j += 5;
    } else if (Object.hasOwn(ESCAPES, code[j + 1])) s += ESCAPES[code[++j]];
    else return null;
  }
  return s;
}

// The tr("...") call at i (after blanks) when a plain literal is its whole first argument: its title
// and the offset of the first token after the call. null for anything else.
function trArg(code, view, i) {
  const blank = (k) => { while (k < view.length && /\s/.test(view[k])) k++; return k; };
  let k = blank(i);
  if (!view.startsWith('tr', k) || NAME_CHAR.test(view[k + 2] || '')) return null;
  const open = blank(k + 2);
  if (view[open] !== '(') return null;
  k = blank(open + 1);
  while (code[k] === '$') k++;
  const title = literal(code, k);
  if (title === null) return null;
  k = blank(skipString(code, k) + 1);
  if (view[k] !== ',' && view[k] !== ')') return null;
  return { title, next: blank(closing(view, open) + 1) };
}

// The title of call(tr("..."), …) at i, just past its (, when that tr() call is the call's whole
// first argument; else null.
function title(fn, i) {
  const arg = trArg(fn.code, fn.view, i);
  return arg && (fn.view[arg.next] === ',' || fn.view[arg.next] === ')') ? arg.title : null;
}

// Whether a function calls call(tr("label"), …), a call as callsIn reads one.
function renders(fn, call, label) {
  if (!fn) return false;
  for (const m of callsIn(fn.view, new RegExp(NAME_START + call + '\\s*\\(', 'gu'))) if (title(fn, m.index + m[0].length) === label) return true;
  return false;
}

// Kotlin's functions: each one's body as code and as view, matched on the view. The body may open on
// a later line than the header.
function functions(code, view) {
  const out = {};
  const re = new RegExp(NAME_START + 'fun\\s+(?:[A-Za-z_.<>]+\\s*\\.\\s*)?([A-Za-z_][A-Za-z0-9_]*)\\s*\\(', 'gu');
  let m;
  while ((m = re.exec(view))) {
    let i = m.index + m[0].length;
    let depth = 1; // the parameter list
    for (; i < view.length && depth; i++) {
      if (view[i] === '(') depth++;
      else if (view[i] === ')') depth--;
    }
    while (i < view.length && view[i] !== '{' && view[i] !== '=' && !isBreak(view[i])) i++;
    while (i < view.length && /\s/.test(view[i])) i++;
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

function settings(already) {
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.kt') && f !== 'SearchIndex.kt').sort();
  // A file's leading #! line is not code.
  const sources = files.map((f) => fs.readFileSync(path.join(SRC, f), 'utf8').replace(/^\uFEFF?#![^\r\n]*/, (s) => ' '.repeat(s.length)));
  const code = blankOut(sources.join('\n'), false);
  const view = blankOut(code, true);
  const fns = functions(code, view);
  for (const name of CONNECTION_ONLY) if (!fns[name]) throw new Error(`gen-search: ${name} is not in the Android sources`);
  for (const [label, [owner, call]] of CONNECTION_LABELS) if (!renders(fns[owner], call, label)) throw new Error(`gen-search: ${label} is not a ${call} in ${owner}`);
  for (const [label, , owner, call] of ALSO_ON) if (!renders(fns[owner], call, label)) throw new Error(`gen-search: ${label} is not a ${call} in ${owner}`);
  const roots = [...view.matchAll(new RegExp(NAME_START + 'Tab\\s*\\.\\s*([A-Za-z]+)\\s*->\\s*([A-Z][A-Za-z0-9]*)\\s*\\(', 'gu'))].map((m) => [m[1], m[2]]);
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
      const shape = fns[f].view;
      let card = '';
      for (const m of callsIn(shape, new RegExp(NAME_START + '(MacCard|SwitchRow|MacRow)\\s*([({])', 'gu'))) {
        if (m[2] === '{') { if (m[1] === 'MacCard') card = ''; continue; }
        const t = title(fns[f], m.index + m[0].length);
        if (m[1] === 'MacCard') { card = t === null ? '' : t; if (t !== null) add(t, page, ''); }
        else if (t !== null) add(t, page, card);
      }
      for (const c of callsIn(shape, new RegExp(NAME_START + '([A-Z][A-Za-z0-9]*)\\s*\\(', 'gu'))) if (fns[c[1]] && !visited.has(c[1])) queue.push(c[1]);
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
