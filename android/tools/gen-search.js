// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Writes android/app/src/main/java/com/twindesk/android/SearchIndex.kt from shared/search-index.js:
// Search's entries for this app (with their pages as MainActivity's Tab names) and its words, so the
// phone finds what the computers find. Run: node android/tools/gen-search.js
// (shared/test/search.js checks it's up to date). It reads the page code as the app writes it today;
// after restructuring a page, check that SearchIndex.kt's diff puts each row on the right page.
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
// {placeholder} (a device's, an app's) isn't a setting to look for; one whose only placeholder is
// {device}, filled with the fixed word "phone", is, and its entry passes the same word. Overview
// and Connection both render OverviewPage, and Overview is walked first, so these labels are
// skipped there and filed on the page that shows them: Connection for most, General for the USB
// status row, Remote for the USB note. An untitled group, or one whose first argument is not a
// tr("...") literal, clears the current group.
const SRC = path.join(__dirname, '..', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android');
// Composables that render only on Connection (pairing, nearby computers, the Android section, the
// Doctor and its details). Labels are inline on OverviewPage, or in a composable General shares.
const CONNECTION_ONLY = new Set(['NearbyComputers', 'PairComputer', 'AndroidSection', 'ConnectionDoctorCard', 'ConnectionDoctorDetails', 'ConnectionFeatureRows']);
const NOT_OVERVIEW_LABELS = new Set(['Switch to', 'USB cable only', 'TwinDesk Network', 'Bluetooth with computers', 'Not found on Wi-Fi yet', 'Connected over USB', 'Connected by USB, the fastest connection for games.']);
// PeerPage is not a Tab.X -> Page() target. The Doctor walk files these on Connection.
const ALSO_ON = [['Screen', 'Overview'], ['Messages', 'Overview']];

// Every composable that draws a setting, named once. A group opens a titled block, a row is one
// setting in it, and a switch row is a row whose control is a switch. Where each lives:
// - Ui.kt (the Mac look-alikes): MacCard, MacRow, SwitchRow
// - M3Ui.kt (Material 3): SettingsGroup, SettingsRow, SettingsSwitchRow
// - AboutPage.kt: AboutSection, AboutRow, AboutSwitchRow
// - MainActivity.kt (Connection): ConnectionGroup, ConnectionRow, ConnectionSwitchRow
// A page's new component goes here. shared/test/search.js fails when one that draws settings is
// left out, so a rename cannot silently drop its rows from Search.
const SETTING_COMPOSABLES = {
  groups: ['MacCard', 'SettingsGroup', 'AboutSection', 'ConnectionGroup'],
  rows: ['MacRow', 'SettingsRow', 'AboutRow', 'ConnectionRow'],
  switchRows: ['SwitchRow', 'SettingsSwitchRow', 'AboutSwitchRow', 'ConnectionSwitchRow'],
};
const GROUPS = new Set(SETTING_COMPOSABLES.groups);
const SETTING_RE = '\\b(' + [...SETTING_COMPOSABLES.groups, ...SETTING_COMPOSABLES.rows, ...SETTING_COMPOSABLES.switchRows].join('|') + ')\\s*(\\(|\\{)';

// The index of the / that ends the block comment at i (the / of /*), counting nested comments
// (`/* a /* b */ c */` is one comment), or code.length when it never ends.
function skipBlockComment(code, i) {
  let depth = 0;
  for (; i < code.length - 1; i++) {
    if (code[i] === '/' && code[i + 1] === '*') { depth++; i++; }
    else if (code[i] === '*' && code[i + 1] === '/') { depth--; i++; if (!depth) return i; }
  }
  return code.length;
}

// The index of the last character of the string, char literal, backtick identifier or comment that
// starts at i, or -1 when none starts there. Every scanner below skips non-code through this one
// function, so they agree on where code is. With marks, each comment it skips, including one
// inside a string's ${...}, is added as [first, last].
function skipToken(code, i, marks) {
  const c = code[i];
  let end = -1;
  if (c === '"') return skipString(code, i, marks);
  // A backtick identifier (`owner's phone`) is one token: a quote or brace inside it must not
  // start a char literal or end a body.
  if (c === '`') {
    end = code.indexOf('`', i + 1);
    return end < 0 ? code.length : end;
  }
  if (c === "'") {
    for (end = i + 1; end < code.length; end++) {
      if (code[end] === '\\') end++;
      else if (code[end] === "'") return end;
    }
    return code.length;
  }
  if (c === '/' && code[i + 1] === '/') {
    end = code.indexOf('\n', i);
    end = (end < 0 ? code.length : end) - 1;
  } else if (c === '/' && code[i + 1] === '*') end = Math.min(skipBlockComment(code, i), code.length - 1);
  if (end >= 0 && marks) marks.push([i, end]);
  return end;
}

// The index of the } that closes the ${...} expression at i (code[i] is {). Inside it Kotlin is
// code again, so strings, char literals and comments are skipped until the matching brace.
function skipTemplate(code, i, marks) {
  let depth = 0;
  for (; i < code.length; i++) {
    const end = skipToken(code, i, marks);
    if (end >= 0) i = end;
    else if (code[i] === '{') depth++;
    else if (code[i] === '}' && !--depth) return i;
  }
  return code.length;
}

// The index of the { that opens a template at the run of dollars at i, or -1 when the run is
// literal text: a string opened with n dollars ($$"…", Kotlin 2.2+) needs at least n before {.
function templateAt(code, i, n) {
  let j = i;
  while (code[j] === '$') j++;
  return j - i >= n && code[j] === '{' ? j : -1;
}

function skipString(code, i, marks) {
  // The dollars just before the opening quote; outside a string they can only be its prefix.
  let n = 0;
  while (code[i - 1 - n] === '$') n++;
  n = Math.max(n, 1);
  if (code.startsWith('"""', i)) {
    // A raw string ends at its own """; a ${...} inside it is code, and may hold another raw string.
    for (i += 3; i < code.length; i++) {
      if (code[i] === '$') {
        const open = templateAt(code, i, n);
        if (open >= 0) i = skipTemplate(code, open, marks);
        else {
          let j = i;
          while (code[j] === '$') j++;
          const end = code[j] === '`' ? code.indexOf('`', j + 1) : -1;
          const nl = code.indexOf('\n', j + 1);
          if (j - i >= n && end > j + 1 && (nl < 0 || end < nl)) i = end;
          else i = j - 1;
        }
      } else if (code.startsWith('"""', i)) return i + 2;
    }
    return i;
  }
  for (i++; i < code.length; i++) {
    if (code[i] === '\\') i++;
    else if (code[i] === '$') {
      const open = templateAt(code, i, n);
      if (open >= 0) i = skipTemplate(code, open, marks);
      else {
        let j = i;
        while (code[j] === '$') j++;
        // A short template over a backtick-quoted name (`a"b}`) is one token: a quote or a brace
        // inside the name belongs to the name, not to the string's end or a body. It is one only
        // when the name is non-empty and its closing backtick is on the same line; otherwise the
        // dollars and the backtick are plain text. A dollar run shorter than the prefix is
        // literal text too, so its backtick stays text.
        const end = code[j] === '`' ? code.indexOf('`', j + 1) : -1;
        const nl = code.indexOf('\n', j + 1);
        if (j - i >= n && end > j + 1 && (nl < 0 || end < nl)) i = end;
        else i = j - 1;
      }
    } else if (code[i] === '"') return i;
  }
  return i;
}

// Kotlin code without its comments, also those inside a string's ${...}. Strings and char literals
// stay as they are, and a comment becomes spaces of the same length (newlines kept), so every
// index still points at the same character as in the original.
function stripComments(code) {
  const marks = [];
  for (let i = 0; i < code.length; i++) {
    const end = skipToken(code, i, marks);
    if (end >= 0) i = end;
  }
  const out = code.split('');
  for (const [a, b] of marks) for (let k = a; k <= b && k < out.length; k++) if (out[k] !== '\n') out[k] = ' ';
  return out.join('');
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
      const end = skipToken(code, i);
      if (end >= 0) i = end;
      else if (c === '(') depth++;
      else if (c === ')') depth--;
    }
    while (i < code.length && code[i] !== '{' && code[i] !== '=' && code[i] !== '\n') i++;
    if (code[i] !== '{') continue;
    const start = i;
    depth = 0;
    for (; i < code.length; i++) {
      const c = code[i];
      const end = skipToken(code, i);
      if (end >= 0) { i = end; continue; }
      if (c === '{') depth++;
      else if (c === '}' && !--depth) break;
    }
    if (!out[m[1]]) out[m[1]] = stripComments(code.slice(start, i + 1));
  }
  return out;
}

// What a title that says "this {device}" passes to tr() on the phone.
const PHONE = ', "device" to "phone"';

// The index of the bracket that closes the one at i ( or {), skipping strings and comments.
function close(code, i) {
  const open = code[i], shut = open === '(' ? ')' : '}';
  let depth = 0;
  for (; i < code.length; i++) {
    const c = code[i];
    const end = skipToken(code, i);
    if (end >= 0) { i = end; continue; }
    if (c === open) depth++;
    else if (c === shut && !--depth) return i;
  }
  return code.length;
}

// The title of the group whose block holds index in a function body, or '' for none or an
// untitled one.
function cardAt(body, index) {
  let card = '';
  const re = new RegExp('\\b(' + SETTING_COMPOSABLES.groups.join('|') + ')\\s*(\\(|\\{)', 'g');
  let m;
  while ((m = re.exec(body))) {
    let open, title = '';
    if (m[2] === '{') open = m.index + m[0].length - 1;
    else {
      open = body.indexOf('{', close(body, m.index + m[0].length - 1));
      title = trArg(body, m.index + m[0].length) || '';
    }
    if (open < 0) continue;
    if (m.index < index && index < close(body, open)) card = title;
  }
  return card;
}

// The tr("...") literal at i, or null when the first argument is not one. `at`, when given, gets
// the index just after the literal's closing quote.
function trArg(body, i, at) {
  while (i < body.length && (body[i] === ' ' || body[i] === '\n' || body[i] === '\r' || body[i] === '\t')) i++;
  if (!body.startsWith('tr("', i)) return null;
  let s = '';
  for (let j = i + 4; j < body.length; j++) {
    if (body[j] === '\\') { s += body[j] + (body[++j] || ''); continue; }
    if (body[j] === '"') { if (at) at.end = j + 1; return JSON.parse('"' + s + '"'); }
    s += body[j];
  }
  return null;
}

function source() {
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.kt') && f !== 'SearchIndex.kt').sort();
  return files.map((f) => fs.readFileSync(path.join(SRC, f), 'utf8')).join('\n');
}

function settings(already, code = source()) {
  for (const name of [...CONNECTION_ONLY, ...NOT_OVERVIEW_LABELS, ...ALSO_ON.map((p) => p[0])]) {
    const ok = CONNECTION_ONLY.has(name) ? new RegExp('\\bfun\\s+' + name + '\\s*\\(').test(code) : code.includes('tr(' + JSON.stringify(name) + ')');
    if (!ok) throw new Error(`gen-search: ${name} is not in the Android sources`);
  }
  const fns = functions(code);
  const roots = [...code.matchAll(/Tab\.([A-Za-z]+)\s*->\s*([A-Z][A-Za-z0-9]*)\(/g)].map((m) => [m[1], m[2]]);
  const seen = new Set(already);
  const out = [];
  const walked = []; // [page, body] for every function each page reaches
  const add = (t, page, card, args = '') => {
    // {device} alone, filled with "phone" in the call itself, is a fixed word, not a device's name.
    const phone = args === PHONE && /^[^{]*\{device\}[^{]*$/.test(t);
    if ((t.includes('{') && !phone) || t.length > 80 || seen.has(t)) return;
    if (page === 'Overview' && NOT_OVERVIEW_LABELS.has(t)) return;
    seen.add(t);
    out.push({ t, page, card, args: phone ? PHONE : '' });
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
      walked.push([page, body]);
      let card = '';
      const re = new RegExp(SETTING_RE, 'g');
      let m;
      while ((m = re.exec(body))) {
        const isGroup = GROUPS.has(m[1]);
        if (m[2] === '{') { if (isGroup) card = ''; continue; }
        const at = {};
        const title = trArg(body, m.index + m[0].length, at);
        const args = title !== null && body.startsWith(PHONE + ')', at.end) ? PHONE : '';
        if (isGroup) { card = title === null ? '' : title; if (title !== null) add(title, page, '', args); }
        else if (title !== null) add(title, page, card, args);
      }
      for (const c of body.matchAll(/\b([A-Z][A-Za-z0-9]*)\(/g)) if (fns[c[1]] && !visited.has(c[1])) queue.push(c[1]);
    }
  }
  for (const [t, page] of ALSO_ON) if (!out.some((e) => e.t === t && e.page === page)) out.push({ t, page, card: '' });
  // A label the walk did not meet as a card or row title (a row's hint, a Note) goes on
  // the page whose code shows it, under the card that holds it there. A label no page reaches is
  // left out: being somewhere in the sources is not the same as being on a page.
  for (const t of NOT_OVERVIEW_LABELS) {
    if (seen.has(t)) continue;
    const lit = 'tr(' + JSON.stringify(t) + ')';
    const hits = walked.filter(([, body]) => body.includes(lit));
    if (!hits.length) continue;
    const [page, body] = hits.find(([p]) => p === 'Connection') || hits[0];
    add(t, page, cardAt(body, body.indexOf(lit)));
  }
  return out;
}

// Every composable in the sources that draws a setting the way the walk reads one: a group takes a
// title and content and writes the title, and a row takes a label and a hint and draws its own
// control (trailing content or a switch). shared/test/search.js asserts each is in
// SETTING_COMPOSABLES: a rename or a new page component that is left out drops its rows from
// Search, and this is what makes that loud.
function settingShapes(code = source()) {
  const fns = functions(code);
  const seen = new Set();
  const out = [];
  for (const m of code.matchAll(/\bfun\s+([A-Z][A-Za-z0-9_]*)\s*\(/g)) {
    const name = m[1];
    if (seen.has(name)) continue; // functions() keeps the first declaration
    seen.add(name);
    const open = m.index + m[0].length - 1;
    const params = code.slice(open + 1, close(code, open));
    const first = /^\s*(?:@\w+(?:\([^)]*\))?\s+)*(\w+)\s*:\s*String/.exec(params);
    if (!first) continue;
    const body = fns[name] || '';
    const content = /@Composable\b[\s\S]*?->\s*Unit/.test(params);
    if ((content && new RegExp('\\bText\\(\\s*' + first[1] + '\\b').test(body))
      || (/\bhint\s*:\s*String\b/.test(params) && (content || /\bon\s*:\s*Boolean\b/.test(params)))) out.push(name);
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
  for (const e of settings(S.forApp('android').map((x) => x.t))) L.push(`        Entry(${q(e.t)}, { tr(${q(e.t)}${e.args || ''}) }, ${q(e.card)}, ${q(e.page)}, ""),`);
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
module.exports = { make, OUT, settings, source, SETTING_COMPOSABLES, settingShapes };
