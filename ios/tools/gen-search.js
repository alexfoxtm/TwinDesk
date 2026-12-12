// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Writes ios/TwinDesk/Core/SearchIndex.swift from shared/search-index.js: Search's entries for this
// app (with their pages as RootView's Page cases) and its words, so the iPhone finds what the
// computers find. It also reads the rows HomeView draws (DenseRow and DenseCard titles), following
// each page's view and the views and properties it uses, so a row is filed on the page that shows
// it. Only row titles are read: hints, buttons and every other string are not settings to find.
// Run: node ios/tools/gen-search.js   (shared/test/search.js checks it's up to date)
'use strict';

const fs = require('fs');
const path = require('path');
const S = require('../../shared/search-index.js');

const UI = path.join(__dirname, '..', 'TwinDesk', 'UI');
const OUT = path.join(__dirname, '..', 'TwinDesk', 'Core', 'SearchIndex.swift');
const q = (s) => JSON.stringify(String(s));
const set = (a) => `[${a.map(q).join(', ')}]`;

// ---- Swift source: strings, comments and braces ----

// A "..." literal from i at its opening quote: [text, end], or [null, end] when it interpolates
// \( … ) (a title with code in it is not a setting's name).
function swiftString(src, i) {
  let out = '', interpolated = false;
  for (i++; i < src.length; i++) {
    const c = src[i];
    if (c === '"') return [interpolated ? null : out, i + 1];
    if (c !== '\\') { out += c; continue; }
    const n = src[++i];
    if (n === '(') { interpolated = true; i = skipInterpolation(src, i) - 1; continue; }
    if (n === 'u' && src[i + 1] === '{') { const end = src.indexOf('}', i); out += String.fromCodePoint(parseInt(src.slice(i + 2, end), 16)); i = end; }
    else out += ({ n: '\n', t: '\t', r: '\r', 0: '\0' })[n] || n;
  }
  return [null, i];
}

// The end of a \( … ) interpolation, i at its "(".
function skipInterpolation(src, i) {
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '"') { i = swiftString(src, i)[1] - 1; continue; }
    if (c === '(') depth++;
    else if (c === ')' && !--depth) return i + 1;
  }
  return i;
}

function skipTrivia(src, i) {
  for (;;) {
    if (i < src.length && /\s/.test(src[i])) { i++; continue; }
    if (src[i] === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) return src.length; continue; }
    if (src[i] === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i); if (i < 0) return src.length; i += 2; continue; }
    return i;
  }
}

// The index after the brace that matches the "{" at i.
function matchBrace(src, i) {
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '"') { i = swiftString(src, i)[1] - 1; continue; }
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) return src.length; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === '{') depth++;
    else if (c === '}' && !--depth) return i + 1;
  }
  return i;
}

// The index after the paren that matches the "(" at i.
function matchParen(src, i) {
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '"') { i = swiftString(src, i)[1] - 1; continue; }
    if (c === '(') depth++;
    else if (c === ')' && !--depth) return i + 1;
  }
  return i;
}

// The body's opening brace after a declaration's signature, or -1 when it has none.
function bodyBrace(src, i) {
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '"') { i = swiftString(src, i)[1] - 1; continue; }
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) return -1; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === '{') return i;
    if (c === '\n') { const k = skipTrivia(src, i); return src[k] === '{' ? k : -1; }
  }
  return -1;
}

// Strings and comments as spaces, so identifiers inside them are not references.
function codeOnly(src) {
  let out = '';
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (c === '"') { const end = swiftString(src, i)[1]; out += ' '.repeat(end - i); i = end; continue; }
    if (c === '/' && src[i + 1] === '/') { const end = src.indexOf('\n', i); const e = end < 0 ? src.length : end; out += ' '.repeat(e - i); i = e; continue; }
    if (c === '/' && src[i + 1] === '*') { const end = src.indexOf('*/', i); const e = end < 0 ? src.length : end + 2; out += ' '.repeat(e - i); i = e; continue; }
    out += c;
    i++;
  }
  return out;
}

// Comments as spaces, strings kept (a row's title is in one).
function stripComments(src) {
  let out = '';
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (c === '"') { const end = swiftString(src, i)[1]; out += src.slice(i, end); i = end; continue; }
    if (c === '/' && src[i + 1] === '/') { const end = src.indexOf('\n', i); const e = end < 0 ? src.length : end; out += ' '.repeat(e - i); i = e; continue; }
    if (c === '/' && src[i + 1] === '*') { const end = src.indexOf('*/', i); const e = end < 0 ? src.length : end + 2; out += ' '.repeat(e - i); i = e; continue; }
    out += c;
    i++;
  }
  return out;
}

// ---- The Swift declarations in HomeView ----

const DECL = /^(?:@[A-Za-z_]\w*(?:\([^)]*\))?\s+|(?:private|fileprivate|internal|public|open|static|final|override|lazy|weak|unowned|mutating|nonmutating)\s+)*(struct|var|func)\s+([A-Za-z_]\w*)/;

// structs: name -> { body, decls }, members: "Owner.name" -> { owner, name, body, decls }.
// `decls` are the ranges of the declarations inside a body, so a body's references skip them.
function parseMembers(src, owner, out) {
  const decls = [];
  let i = 0;
  while (i < src.length) {
    i = skipTrivia(src, i);
    if (i >= src.length) break;
    if (src[i] === '"') { i = swiftString(src, i)[1]; continue; }
    const m = DECL.exec(src.slice(i));
    if (m) {
      const brace = bodyBrace(src, i + m[0].length);
      if (brace >= 0) {
        const end = matchBrace(src, brace);
        const body = src.slice(brace + 1, end - 1);
        const node = { body, decls: [] };
        if (m[1] === 'struct') { out.structs.set(m[2], node); node.decls = parseMembers(body, m[2], out); }
        else { node.owner = owner; node.name = m[2]; out.members.set(owner + '.' + m[2], node); node.decls = parseMembers(body, owner, out); }
        decls.push([i, end]);
        i = end;
        continue;
      }
      i = src.indexOf('\n', i);
      if (i < 0) i = src.length;
      continue;
    }
    if (src[i] === '{') { i = matchBrace(src, i); continue; }
    i++;
  }
  return decls;
}

function maskRanges(src, ranges) {
  const a = src.split('');
  for (const [from, to] of ranges) for (let i = from; i < to; i++) if (a[i] !== '\n') a[i] = ' ';
  return a.join('');
}

// The views and properties a body uses, to follow: type inits and this owner's members, with where
// each appears.
function references(text, owner, out) {
  const refs = [];
  for (const m of text.matchAll(/\b([A-Z][A-Za-z0-9_]*)\s*\(/g)) if (out.structs.has(m[1])) refs.push({ kind: 'struct', name: m[1], at: m.index });
  if (owner) for (const m of text.matchAll(/\b([a-z][A-Za-z0-9_]*)\b/g)) if (out.members.has(owner + '.' + m[1])) refs.push({ kind: 'member', owner, name: m[1], at: m.index });
  return refs;
}

// The if blocks in a body: [start, end, condition]. `else if` counts as its own if.
function guards(src) {
  const out = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '"') { i = swiftString(src, i)[1] - 1; continue; }
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (!src.startsWith('if', i) || /[\w.]/.test(src[i - 1] || '') || /[\w]/.test(src[i + 2] || '')) continue;
    let j = i + 2, depth = 0;
    for (; j < src.length; j++) {
      const ch = src[j];
      if (ch === '"') { j = swiftString(src, j)[1] - 1; continue; }
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      else if (ch === '{' && !depth) break;
      else if (ch === '}' && !depth) { j = src.length; break; }
    }
    if (src[j] === '{') out.push([j, matchBrace(src, j), src.slice(i + 2, j)]);
  }
  return out;
}

// ---- The rows a body draws ----

// The title expression of one DenseRow or DenseCard call, or null when it has none.
function titleExpr(args) {
  let depth = 0;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === '"') { i = swiftString(args, i)[1] - 1; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && args.startsWith('title', i) && !/\w/.test(args[i - 1] || '') && !/\w/.test(args[i + 5] || '')) {
      let j = i + 5;
      while (/\s/.test(args[j] || '')) j++;
      if (args[j] !== ':') continue;
      j++;
      let k = j, d = 0;
      for (; k < args.length; k++) {
        const ch = args[k];
        if (ch === '"') { k = swiftString(args, k)[1] - 1; continue; }
        if (ch === '(' || ch === '[' || ch === '{') d++;
        else if (ch === ')' || ch === ']' || ch === '}') { if (!d) break; d--; }
        else if (ch === ',' && !d) break;
      }
      return args.slice(j, k).trim();
    }
  }
  return null;
}

// A ternary at the top level: [then, else], or null. ?. and ?? are not ternaries.
function splitTernary(expr) {
  let depth = 0, q = -1;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c === '"') { i = swiftString(expr, i)[1] - 1; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && c === '?' && expr[i + 1] !== '?' && expr[i + 1] !== '.') { q = i; break; }
  }
  if (q < 0) return null;
  let depth2 = 0, nested = 0;
  for (let i = q + 1; i < expr.length; i++) {
    const c = expr[i];
    if (c === '"') { i = swiftString(expr, i)[1] - 1; continue; }
    if (c === '(' || c === '[' || c === '{') depth2++;
    else if (c === ')' || c === ']' || c === '}') depth2--;
    else if (depth2 === 0 && c === '?') { if (expr[i + 1] === '?' || expr[i + 1] === '.') i++; else nested++; }
    else if (depth2 === 0 && c === ':') {
      if (nested) nested--;
      else return [expr.slice(q + 1, i), expr.slice(i + 1)];
    }
  }
  return null;
}

// The strings a title expression can show: every branch of a ternary, a tr("...") or a plain
// literal, and every tr("...") a property it names returns.
function titleValues(expr, owner, out, seen) {
  expr = expr.trim();
  if (!expr) return [];
  const t = splitTernary(expr);
  if (t) return [...titleValues(t[0], owner, out, seen), ...titleValues(t[1], owner, out, seen)];
  const lit = /^tr\(\s*"/.exec(expr);
  if (lit) { const s = swiftString(expr, lit[0].length - 1)[0]; return s === null ? [] : [s]; }
  if (expr[0] === '"') { const s = swiftString(expr, 0)[0]; return s === null ? [] : [s]; }
  if (/^[A-Za-z_]\w*$/.test(expr)) return propertyTitles(owner, expr, out, seen);
  return [];
}

// The tr("...") strings a property's body returns, and those of the properties it names.
function propertyTitles(owner, name, out, seen) {
  const key = owner + '.' + name;
  if (seen.has(key) || !out.members.has(key)) return [];
  seen.add(key);
  const body = stripComments(out.members.get(key).body);
  const found = [];
  for (const m of body.matchAll(/\btr\(\s*"/g)) {
    const s = swiftString(body, m.index + m[0].length - 1)[0];
    if (s !== null) found.push(s);
  }
  for (const m of body.matchAll(/\b([a-z][A-Za-z0-9_]*)\b/g)) {
    if (m[1] !== name) found.push(...propertyTitles(owner, m[1], out, seen));
  }
  return found;
}

function titles(body, owner, out) {
  const src = stripComments(body);
  const found = [];
  for (const m of src.matchAll(/\b(DenseRow|DenseCard)\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const expr = titleExpr(src.slice(open + 1, matchParen(src, open)));
    if (expr !== null) found.push(...titleValues(expr, owner, out, new Set()));
  }
  return found;
}

// ---- The pages and what they show ----

// RootView's Page cases and the view each opens: [page, ViewName].
function pageRoots() {
  const src = fs.readFileSync(path.join(UI, 'RootView.swift'), 'utf8');
  const cases = new Set(/enum Page[^{]*\{\s*case ([^\n]+)/.exec(src)[1].split(',').map((x) => x.trim()));
  const pages = [];
  for (const m of src.matchAll(/case \.([a-z][a-z0-9]*):\s*([A-Z][A-Za-z0-9]*)\(\)/g)) {
    if (cases.has(m[1]) && !pages.some((p) => p[0] === m[1])) pages.push([m[1], m[2]]);
  }
  return pages;
}

// Every setting HomeView shows, as { t, page }: each page's view, and the views and properties it
// uses, followed in turn. A title with a {placeholder} is not a setting to look for.
function settings(already) {
  const out = { structs: new Map(), members: new Map() };
  // HomeView draws the pages; DoctorView is the Connection page's Doctor card, followed from it.
  for (const file of ['HomeView.swift', 'DoctorView.swift']) {
    parseMembers(fs.readFileSync(path.join(UI, file), 'utf8'), null, out);
  }
  const seen = new Set(already);
  const found = [];
  const add = (t, page) => {
    if (t === null || t.includes('{') || t.length > 80 || seen.has(t)) return;
    seen.add(t);
    found.push({ t, page });
  };
  for (const [page, view] of pageRoots()) {
    if (!out.structs.has(view)) continue;
    const visited = new Set();
    const queue = [{ kind: 'struct', name: view, page }];
    while (queue.length) {
      const n = queue.shift();
      const id = `${n.kind}:${n.owner || ''}.${n.name}`;
      if (visited.has(id)) continue;
      visited.add(id);
      // A struct is the page's view: what it shows is its body.
      if (n.kind === 'struct') {
        if (out.members.has(n.name + '.body')) queue.push({ kind: 'member', owner: n.name, name: 'body', page: n.page });
        continue;
      }
      const node = out.members.get(n.owner + '.' + n.name);
      if (!node) continue;
      for (const t of titles(node.body, n.owner, out)) add(t, n.page);
      const text = codeOnly(maskRanges(node.body, node.decls));
      const gs = guards(text);
      for (const r of references(text, n.owner, out)) {
        // A row that needs a live computer session is not the page's: in peer mode the same
        // page shows PeerPageView instead, which does not have it.
        if (gs.some(([a, b, cond]) => r.at >= a && r.at < b && /\bcore\.connected\b/.test(cond))) continue;
        queue.push({ ...r, page: n.page });
      }
    }
  }
  return found;
}

function make() {
  const L = [];
  L.push('// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.');
  L.push('// Generated by ios/tools/gen-search.js from shared/search-index.js: don’t edit.');
  L.push('// Search’s entries (what each is called, the words people use for it, its page, which way it goes) and words.');
  L.push('import Foundation');
  L.push('');
  L.push('enum SearchIndex {');
  L.push('    struct Entry { let en: String; let title: () -> String; let k: String; let page: String; let dir: String }');
  L.push('');
  L.push('    static let entries: [Entry] = [');
  for (const e of S.forApp('ios')) L.push(`        Entry(en: ${q(e.t)}, title: { tr(${q(e.t)}) }, k: ${q(e.k)}, page: ${q(e.id)}, dir: ${q(e.dir || '')}),`);
  L.push('        // Each setting on the pages (found in the app’s own code), after the entries above.');
  for (const e of settings(S.forApp('ios').map((x) => x.t))) L.push(`        Entry(en: ${q(e.t)}, title: { tr(${q(e.t)}) }, k: "", page: ${q(e.page)}, dir: ""),`);
  L.push('    ]');
  L.push('');
  const syn = Object.entries(S.SYN);
  L.push('    static let syn: [String: String] = [');
  for (let i = 0; i < syn.length; i += 6) L.push('        ' + syn.slice(i, i + 6).map(([a, b]) => `${q(a)}: ${q(b)}`).join(', ') + ',');
  L.push('    ]');
  L.push(`    static let stop: Set<String> = ${set(S.STOP)}`);
  L.push(`    static let to: Set<String> = ${set(S.TO)}`);
  L.push(`    static let light: Set<String> = ${set(S.LIGHT)}`);
  L.push('}');
  return L.join('\n') + '\n';
}

if (require.main === module) fs.writeFileSync(OUT, make());
module.exports = { make, OUT };
