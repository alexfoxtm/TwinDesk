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
// more than one). A name with a {placeholder} (a device's, an app's) isn't a setting to look for.
// Overview and Connection are both OverviewPage(connection). Each tab keeps only the branches that
// can run for its flag, so a row that exists only when connection is true is listed on Connection.
const SRC = path.join(__dirname, '..', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android');

function skipString(code, i) {
  if (code.startsWith('"""', i)) return code.indexOf('"""', i + 3) + 2;
  for (i++; i < code.length; i++) {
    if (code[i] === '\\') i++;
    else if (code[i] === '"') return i;
  }
  return i;
}

// Kotlin's functions and their bodies (braces matched outside strings and comments).
function functions(code) {
  const out = {};
  const re = /\bfun\s+(?:[A-Za-z_.<>]+\.)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  let m;
  while ((m = re.exec(code))) {
    let i = m.index + m[0].length;
    let depth = 1; // the parameter list
    for (; i < code.length && depth; i++) {
      const c = code[i];
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === '"') i = skipString(code, i);
    }
    while (i < code.length && code[i] !== '{' && code[i] !== '=' && code[i] !== '\n') i++;
    if (code[i] !== '{') continue;
    const start = i;
    depth = 0;
    for (; i < code.length; i++) {
      const c = code[i];
      if (c === '"') { i = skipString(code, i); continue; }
      if (c === '/' && code[i + 1] === '/') { i = code.indexOf('\n', i); if (i < 0) i = code.length; continue; }
      if (c === '/' && code[i + 1] === '*') { i = code.indexOf('*/', i) + 1; continue; }
      if (c === '{') depth++;
      else if (c === '}' && !--depth) break;
    }
    if (!out[m[1]]) out[m[1]] = code.slice(start, i + 1);
  }
  return out;
}

function isWord(code, i, w) {
  if (!code.startsWith(w, i)) return false;
  const ident = /[A-Za-z0-9_]/;
  return !ident.test(i > 0 ? code[i - 1] : '') && !ident.test(code[i + w.length] || '');
}

function skipWs(code, i, limit) {
  while (i < limit) {
    const c = code[i];
    if (c === ' ' || c === '\n' || c === '\r' || c === '\t') { i++; continue; }
    if (c === '/' && code[i + 1] === '/') { i = code.indexOf('\n', i); if (i < 0) return limit; i++; continue; }
    if (c === '/' && code[i + 1] === '*') { const j = code.indexOf('*/', i); i = j < 0 ? limit : j + 2; continue; }
    break;
  }
  return i;
}

function matchDelim(code, i, open, close, limit) {
  let depth = 0;
  for (let p = i; p < limit; p++) {
    const c = code[p];
    if (c === '"') { p = skipString(code, p); continue; }
    if (c === '/' && code[p + 1] === '/') { p = code.indexOf('\n', p); if (p < 0 || p >= limit) return -1; continue; }
    if (c === '/' && code[p + 1] === '*') { const j = code.indexOf('*/', p); p = j < 0 ? limit : j + 1; continue; }
    if (c === open) depth++;
    else if (c === close && !--depth) return p;
  }
  return -1;
}

// The end of one statement, including a whole if/else chain. Stops before a following `else`.
function statementEnd(code, start, limit) {
  let i = skipWs(code, start, limit);
  if (i >= limit) return limit;
  if (isWord(code, i, 'if')) return ifChainEnd(code, i, limit);
  if (code[i] === '{') {
    const end = matchDelim(code, i, '{', '}', limit);
    return end < 0 ? limit : end + 1;
  }
  let paren = 0;
  let brace = 0;
  while (i < limit) {
    const c = code[i];
    if (c === '"') { i = skipString(code, i) + 1; continue; }
    if (c === '/' && code[i + 1] === '/') {
      const n = code.indexOf('\n', i);
      if (paren === 0 && brace === 0) return n < 0 || n >= limit ? limit : n + 1;
      i = n < 0 ? limit : n + 1;
      continue;
    }
    if (c === '/' && code[i + 1] === '*') { const j = code.indexOf('*/', i); i = j < 0 ? limit : j + 2; continue; }
    if (c === '(') { paren++; i++; }
    else if (c === ')') { if (paren > 0) paren--; i++; }
    else if (c === '{') { brace++; i++; }
    else if (c === '}') {
      if (brace === 0 && paren === 0) return i;
      if (brace > 0) brace--;
      i++;
    } else if ((c === '\n' || c === ';') && paren === 0 && brace === 0) return i + 1;
    else if (paren === 0 && brace === 0 && isWord(code, i, 'else')) return i;
    else i++;
  }
  return i;
}

function ifChainEnd(code, i, limit) {
  let j = skipWs(code, i + 2, limit);
  if (code[j] !== '(') return Math.min(i + 2, limit);
  const condEnd = matchDelim(code, j, '(', ')', limit);
  if (condEnd < 0) return limit;
  j = statementEnd(code, condEnd + 1, limit);
  j = skipWs(code, j, limit);
  if (isWord(code, j, 'else')) j = statementEnd(code, j + 4, limit);
  return j;
}

function splitIf(code, i, limit) {
  if (!isWord(code, i, 'if')) return null;
  const j = skipWs(code, i + 2, limit);
  if (code[j] !== '(') return null;
  const condEnd = matchDelim(code, j, '(', ')', limit);
  if (condEnd < 0) return null;
  const thenStart = skipWs(code, condEnd + 1, limit);
  const thenEnd = statementEnd(code, thenStart, limit);
  let elseStart = null;
  let elseEnd = null;
  let end = thenEnd;
  const e = skipWs(code, thenEnd, limit);
  if (isWord(code, e, 'else')) {
    elseStart = skipWs(code, e + 4, limit);
    elseEnd = statementEnd(code, elseStart, limit);
    end = elseEnd;
  }
  if (end <= i) return null;
  return { cond: code.slice(j + 1, condEnd), thenStart, thenEnd, elseStart, elseEnd, end };
}

// `connection` is OverviewPage's flag. Anything else in the condition stays unknown, so a branch
// is removed only when this flag makes it impossible (connection && … is impossible when the flag
// is false; !connection && … is impossible when the flag is true).
function connectionValue(cond, connection) {
  const ts = [];
  let i = 0;
  const pushUnk = (from) => {
    let depth = 0;
    let p = from;
    while (p < cond.length) {
      if (cond[p] === '"') { p = skipString(cond, p) + 1; continue; }
      if (cond.startsWith('&&', p) && depth === 0) break;
      if (cond.startsWith('||', p) && depth === 0) break;
      if (cond[p] === '(') depth++;
      else if (cond[p] === ')') { if (depth === 0) break; depth--; }
      p++;
    }
    ts.push('unk');
    return p;
  };
  while (i < cond.length) {
    const c = cond[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && cond[i + 1] === '/') { i = cond.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && cond[i + 1] === '*') { const j = cond.indexOf('*/', i); i = j < 0 ? cond.length : j + 2; continue; }
    if (c === '"') { i = pushUnk(i); continue; }
    if (cond.startsWith('&&', i)) { ts.push('&&'); i += 2; continue; }
    if (cond.startsWith('||', i)) { ts.push('||'); i += 2; continue; }
    if (c === '!' && cond[i + 1] !== '=') { ts.push('!'); i++; continue; }
    if (c === '(') { ts.push('('); i++; continue; }
    if (c === ')') { ts.push(')'); i++; continue; }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (/[A-Za-z0-9_]/.test(cond[j] || '')) j++;
      if (cond.slice(i, j) === 'connection') { ts.push('conn'); i = j; }
      else i = pushUnk(i);
      continue;
    }
    i = pushUnk(i);
  }
  let p = 0;
  const peek = () => ts[p];
  const eat = () => ts[p++];
  const and3 = (a, b) => (a === false || b === false ? false : a === true && b === true ? true : null);
  const or3 = (a, b) => (a === true || b === true ? true : a === false && b === false ? false : null);
  const not3 = (a) => (a === true ? false : a === false ? true : null);
  function primary() {
    if (peek() === '(') { eat(); const v = or(); if (peek() === ')') eat(); return v; }
    if (peek() === 'conn') { eat(); return connection; }
    if (peek() === 'unk') { eat(); return null; }
    return null;
  }
  function unary() {
    if (peek() === '!') { eat(); return not3(unary()); }
    return primary();
  }
  function and() {
    let v = unary();
    while (peek() === '&&') { eat(); v = and3(v, unary()); }
    return v;
  }
  function or() {
    let v = and();
    while (peek() === '||') { eat(); v = or3(v, and()); }
    return v;
  }
  const v = or();
  return p === ts.length ? v : null;
}

// Drop if/else branches the connection flag cannot reach. Other functions are copied whole.
function forConnection(body, connection) {
  if (connection == null) return body;
  function region(start, end) {
    let out = '';
    let i = start;
    while (i < end) {
      const c = body[i];
      if (c === '"') {
        const j = skipString(body, i);
        const to = Math.min((j < 0 ? end : j + 1), end);
        out += body.slice(i, to);
        i = to;
        continue;
      }
      if (c === '/' && body[i + 1] === '/') {
        const j = body.indexOf('\n', i);
        const to = j < 0 ? end : Math.min(j + 1, end);
        out += body.slice(i, to);
        i = to;
        continue;
      }
      if (c === '/' && body[i + 1] === '*') {
        const j = body.indexOf('*/', i);
        const to = j < 0 ? end : Math.min(j + 2, end);
        out += body.slice(i, to);
        i = to;
        continue;
      }
      if (isWord(body, i, 'if')) {
        const parsed = splitIf(body, i, end);
        if (!parsed) { out += c; i++; continue; }
        const v = connectionValue(parsed.cond, connection);
        if (v !== false) out += region(parsed.thenStart, parsed.thenEnd);
        if (parsed.elseStart != null && v !== true) out += region(parsed.elseStart, parsed.elseEnd);
        i = parsed.end;
        continue;
      }
      out += c;
      i++;
    }
    return out;
  }
  return region(0, body.length);
}

function settings(already) {
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.kt') && f !== 'SearchIndex.kt').sort();
  const code = files.map((f) => fs.readFileSync(path.join(SRC, f), 'utf8')).join('\n');
  const fns = functions(code);
  const roots = [...code.matchAll(/Tab\.([A-Za-z]+)\s*->\s*([A-Z][A-Za-z0-9]*)\(/g)].map((m) => [m[1], m[2]]);
  const seen = new Set(already);
  const out = [];
  // An untitled `MacCard {` opens a group with no name. The row regex does not see it, so without
  // this the next row would keep the previous card's title (USB cable only under "Switch to").
  const label = /\bMacCard\s*\{|\b(MacCard|SwitchRow|MacRow)\(\s*tr\("((?:[^"\\]|\\.)*)"/g;
  for (const [page, root] of roots) {
    const visited = new Set();
    const queue = [{ name: root, connection: root === 'OverviewPage' ? page === 'Connection' : null }];
    while (queue.length) {
      const item = queue.shift();
      if (visited.has(item.name) || !fns[item.name]) continue;
      visited.add(item.name);
      const body = forConnection(fns[item.name], item.connection);
      let card = '';
      for (const m of body.matchAll(label)) {
        if (m[1] == null) { card = ''; continue; }
        const t = JSON.parse('"' + m[2] + '"');
        if (m[1] === 'MacCard') card = t;
        if (t.includes('{') || t.length > 80 || seen.has(t)) continue;
        seen.add(t);
        out.push({ t, page, card: m[1] === 'MacCard' ? '' : card });
      }
      for (const c of body.matchAll(/\b([A-Z][A-Za-z0-9]*)\(/g)) if (fns[c[1]] && !visited.has(c[1])) queue.push({ name: c[1], connection: null });
    }
  }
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
