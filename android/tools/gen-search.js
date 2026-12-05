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

function skipString(code, i) {
  if (code.startsWith('"""', i)) return code.indexOf('"""', i + 3) + 2;
  for (i++; i < code.length; i++) {
    if (code[i] === '\\') i++;
    else if (code[i] === '"') return i;
  }
  return i;
}

// A char literal at i ('"', '\n', '}'): the index of its closing quote, or i when it is not one.
function skipChar(code, i) {
  const end = code[i + 1] === '\\' ? code.indexOf("'", i + 2) : i + 2;
  return code[end] === "'" ? end : i;
}

// Kotlin with its comments blanked out (strings and line breaks kept), so a commented-out call is not code.
function uncomment(code) {
  let out = '';
  for (let i = 0; i < code.length; i++) {
    let end = i;
    if (code[i] === '"') end = skipString(code, i);
    else if (code[i] === "'") end = skipChar(code, i);
    else if (code.startsWith('//', i)) {
      end = code.indexOf('\n', i);
      if (end < 0) end = code.length;
      out += ' '.repeat(end - i);
      i = end - 1;
      continue;
    } else if (code.startsWith('/*', i)) {
      let depth = 0;
      for (end = i; end < code.length;) {
        if (code.startsWith('/*', end)) { depth++; end += 2; } else if (code.startsWith('*/', end)) { end += 2; if (!--depth) break; } else end++;
      }
      out += code.slice(i, end).replace(/[^\n]/g, ' ');
      i = end - 1;
      continue;
    }
    if (end < i) end = code.length - 1;
    out += code.slice(i, end + 1);
    i = end;
  }
  return out;
}

// Whether body calls `call(tr("label"), …)` as code (outside strings) with that tr() as its whole first argument.
function renders(body, call, label) {
  const lit = 'tr(' + JSON.stringify(label) + ')';
  for (let i = 0; body && i < body.length; i++) {
    if (body[i] === '"') { const e = skipString(body, i); i = e < i ? body.length : e; continue; }
    if (body[i] === "'") { i = skipChar(body, i); continue; }
    if (!body.startsWith(call, i) || /\w/.test(body[i - 1] || '')) continue;
    const open = /^\s*\(\s*/.exec(body.slice(i + call.length, i + call.length + 200));
    if (!open) continue;
    const at = i + call.length + open[0].length;
    if (body.startsWith(lit, at) && /^\s*[,)]/.test(body.slice(at + lit.length, at + lit.length + 200))) return true;
  }
  return false;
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
  const code = uncomment(files.map((f) => fs.readFileSync(path.join(SRC, f), 'utf8')).join('\n'));
  const fns = functions(code);
  for (const name of CONNECTION_ONLY) if (!fns[name]) throw new Error(`gen-search: ${name} is not in the Android sources`);
  for (const [label, [owner, call]] of CONNECTION_LABELS) if (!renders(fns[owner], call, label)) throw new Error(`gen-search: ${label} is not a ${call} in ${owner}`);
  for (const [label, , owner, call] of ALSO_ON) if (!renders(fns[owner], call, label)) throw new Error(`gen-search: ${label} is not a ${call} in ${owner}`);
  const roots = [...code.matchAll(/Tab\.([A-Za-z]+)\s*->\s*([A-Z][A-Za-z0-9]*)\(/g)].map((m) => [m[1], m[2]]);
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
      const body = fns[f];
      let card = '';
      const re = /\b(MacCard|SwitchRow|MacRow)\s*(\(|\{)/g;
      let m;
      while ((m = re.exec(body))) {
        if (m[2] === '{') { if (m[1] === 'MacCard') card = ''; continue; }
        const title = trArg(body, m.index + m[0].length);
        if (m[1] === 'MacCard') { card = title === null ? '' : title; if (title !== null) add(title, page, ''); }
        else if (title !== null) add(title, page, card);
      }
      for (const c of body.matchAll(/\b([A-Z][A-Za-z0-9]*)\(/g)) if (fns[c[1]] && !visited.has(c[1])) queue.push(c[1]);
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
