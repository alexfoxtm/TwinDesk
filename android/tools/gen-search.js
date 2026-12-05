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
// more than one). A call's named true/false arguments decide the if branches of the composable it
// calls: Overview and Connection both render OverviewPage, with connection = false and true, so
// an if (connection && …) branch is walked only for Connection. A name with a {placeholder} (a
// device's, an app's) isn't a setting to look for. An untitled MacCard, or one whose first argument
// is not a tr("...") literal, clears the current group.
const SRC = path.join(__dirname, '..', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android');
// PeerPage is not a Tab.X -> Page() target: while a phone is connected, the composable that holds
// those targets renders PeerPage instead, and its card offers these rows on Overview too. The walk
// finds the same rows on Connection, in the connection doctor.
const ALSO_ON = [['Screen', 'Overview', 'PeerPage', 'row'], ['Messages', 'Overview', 'PeerPage', 'row']];

// Kotlin identifier characters are letters, decimal digits and _. NAME_START is a lookbehind: a name
// matched after it is not the tail of a longer one.
const NAME_CHAR = /[\p{L}\p{Nd}_]/u;
const NAME_START = '(?<![\\p{L}\\p{Nd}_])';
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
// one token, and a `backtick name` reads as ___, a name none of the scans look for.
function blankOut(code, view) {
  let out = '';
  for (let i = 0; i < code.length; i++) {
    const end = skipToken(code, i);
    if (end === i) { out += code[i]; continue; }
    const text = code.slice(i, end + 1);
    if (code[i] === '/') out += ' '.repeat(text.length);
    else if (!view) out += text;
    else if (code[i] === '`') out += '_'.repeat(text.length);
    else out += code[i] + text.slice(1).replace(/[^\r\n]/g, ' ');
    i = end;
  }
  return out;
}

// Whether the name at offset at in a view is called there: not an annotation (@Name), not a label
// after return, break, continue, this or super, and not a callable reference (::Name). A label in
// front, label@Name(), still calls it.
function callee(view, at) {
  const before = view.slice(Math.max(0, at - 200), at);
  const label = /(?:^|[^\p{L}\p{Nd}_])([\p{L}\p{Nd}_]*)@$/u.exec(before);
  if (label) return label[1] !== '' && !JUMPS.has(label[1]);
  return !/::\s*$/.test(before);
}

// The last offset of the expression that starts at k in a view. It runs to the end of its line, past
// any brackets opened on it, and stops at a ; or at the bracket that closes around it. A branch also
// stops at a , or an else.
function expressionEnd(view, k, branch = false) {
  for (let depth = 0; k < view.length; k++) {
    const c = view[k];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) { if (!depth) break; depth--; }
    else if (!depth && (isBreak(c) || c === ';' || (branch && (c === ',' || (c === 'e' && keywordAt(view, k, 'else')))))) break;
  }
  return k - 1;
}

// Ranges of a function's view holding local content that does not run. A val or var whose value has a
// lambda in it (val row = @Composable { … }, or remember { … } around one) runs where its name is used,
// so it runs only when the name is mentioned somewhere that runs itself: outside the skip ranges and
// outside other content that does not run.
function deadContent(view, skip) {
  let dead = [];
  const re = new RegExp(NAME_START + '(?:val|var)\\s+([\\p{L}_][\\p{L}\\p{Nd}_]*)\\s*(?::[^=\\r\\n]*)?=(?!=)', 'gu');
  for (const m of view.matchAll(re)) {
    let k = m.index + m[0].length;
    while (k < view.length && /\s/.test(view[k])) k++;
    const last = expressionEnd(view, k);
    if (!view.slice(k, last + 1).includes('{')) continue;
    const uses = [...view.matchAll(new RegExp(NAME_START + m[1] + '(?![\\p{L}\\p{Nd}_])', 'gu'))].map((u) => u.index).filter((u) => u < m.index || u > last);
    dead.push({ range: [m.index, last], uses });
  }
  const inside = (i, ranges) => ranges.some(([a, b]) => i >= a && i <= b);
  for (;;) {
    const ranges = skip.concat(dead.map((d) => d.range));
    const live = dead.filter((d) => d.uses.some((u) => !inside(u, ranges)));
    if (!live.length) return dead.map((d) => d.range);
    dead = dead.filter((d) => !live.includes(d));
  }
}

// The matches of re in a view (its match ends at the call's ( or {) where the name is called, outside
// the skip ranges and outside local content that does not run. A line break before the bracket means
// no call: Kotlin ends the expression there at statement level. Inside brackets or a when condition
// Kotlin reads on, and such a call is missed.
function* callsIn(view, re, skip = []) {
  const gone = skip.concat(deadContent(view, skip));
  for (const m of view.matchAll(re)) {
    if (/[\r\n]/.test(m[0]) || !callee(view, m.index) || gone.some(([a, b]) => m.index >= a && m.index <= b)) continue;
    yield m;
  }
}

// The bracket that closes the one at i in a view.
function closing(view, i) {
  let depth = 0;
  for (let j = i; j < view.length; j++) {
    if ('([{'.includes(view[j])) depth++;
    else if (')]}'.includes(view[j]) && !--depth) return j;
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

// The title of call(tr("..."), …) at i, just past its (: its first argument, or the argument named
// as the composable's first parameter (MacCard(title = tr("..."))), when that tr() call is the whole
// argument; else null.
function title(fn, i, first) {
  const whole = (k) => {
    const arg = trArg(fn.code, fn.view, k);
    return arg && (fn.view[arg.next] === ',' || fn.view[arg.next] === ')') ? arg.title : null;
  };
  const positional = whole(i);
  if (positional !== null || !first) return positional;
  for (const [a, b] of args(fn.view, i - 1)) {
    const named = new RegExp('^\\s*' + first + '\\s*=(?!=)', 'u').exec(fn.view.slice(a, b + 1));
    if (named) return whole(a + named[0].length);
  }
  return null;
}

// The arguments of the call whose ( is at open in a view, as [first, last] offsets, blank ones left out.
function args(view, open) {
  const close = closing(view, open);
  const out = [];
  for (let j = open + 1, from = j, depth = 0; j <= close; j++) {
    const c = view[j];
    if (j === close || (!depth && c === ',')) {
      if (/\S/.test(view.slice(from, j))) out.push([from, j - 1]);
      from = j + 1;
    } else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
  }
  return out;
}

// Whether a function calls call(tr("label"), …), a call as callsIn reads one.
function renders(fn, call, label) {
  if (!fn) return false;
  for (const m of callsIn(fn.view, new RegExp(NAME_START + call + '\\s*\\(', 'gu'))) if (title(fn, m.index + m[0].length) === label) return true;
  return false;
}

// Kotlin's functions by name, each name's definitions in file order. A definition has its body as code
// and as view (matched on the view: a { block } that may open on a later line than the header, or the
// expression after =), where the body starts, its first parameter's name, and how many arguments it
// takes (min to max).
function functions(code, view) {
  const out = {};
  const re = new RegExp(NAME_START + 'fun\\s+(?:[A-Za-z_.<>]+\\s*\\.\\s*)?([A-Za-z_][A-Za-z0-9_]*)\\s*\\(', 'gu');
  for (const m of view.matchAll(re)) {
    const open = m.index + m[0].length - 1;
    let i = closing(view, open) + 1;
    while (i < view.length && view[i] !== '{' && view[i] !== '=' && !isBreak(view[i])) i++;
    let end;
    if (view[i] === '=' && view[i + 1] !== '=') {
      i++;
      while (i < view.length && /\s/.test(view[i])) i++;
      end = expressionEnd(view, i);
    } else {
      while (i < view.length && /\s/.test(view[i])) i++;
      if (view[i] !== '{') continue;
      end = closing(view, i);
    }
    const params = args(view, open).map(([a, b]) => view.slice(a, b + 1));
    const vararg = params.some((p) => /^\s*(?:@\S+\s+)*vararg\s/.test(p));
    const first = /^\s*(?:@\S+\s+)*(?:(?:vararg|noinline|crossinline)\s+)?([\p{L}_][\p{L}\p{Nd}_]*)\s*:/u.exec(params[0] || '');
    (out[m[1]] ||= []).push({
      code: code.slice(i, end + 1), view: view.slice(i, end + 1), at: i, first: first && first[1],
      min: params.filter((p) => !/:[^=]*=/.test(p)).length - (vararg ? 1 : 0), max: vararg ? Infinity : params.length,
    });
  }
  return out;
}

// Whether the keyword word stands at offset k in a view.
function keywordAt(view, k, word) {
  const re = new RegExp(NAME_START + word + '(?![\\p{L}\\p{Nd}_])', 'uy');
  re.lastIndex = k;
  return re.test(view);
}

// The branch that starts after offset i in a view, as [first, last]: a { block }, an if with its own
// else, or one statement or argument, which runs to the end of its line (past any brackets opened on
// it), to a ; or a , or to an else.
function branch(view, i) {
  let k = i;
  while (k < view.length && /\s/.test(view[k])) k++;
  if (view[k] === '{') return [k, closing(view, k)];
  const first = k;
  if (keywordAt(view, k, 'if')) {
    let p = k + 2;
    while (/\s/.test(view[p] || '')) p++;
    if (view[p] === '(') {
      const then = branch(view, closing(view, p) + 1);
      return [first, (elseAfter(view, then[1] + 1) || then)[1]];
    }
  }
  return [first, expressionEnd(view, k, true)];
}

// The else branch after offset i in a view (past blanks, line breaks and one ;), or null. An else ->
// is a when's last entry, not an else.
function elseAfter(view, i) {
  let k = i;
  const blanks = () => { while (k < view.length && /\s/.test(view[k])) k++; };
  blanks();
  if (view[k] === ';') { k++; blanks(); }
  if (!keywordAt(view, k, 'else')) return null;
  let a = k + 4;
  while (/\s/.test(view[a] || '')) a++;
  return view.startsWith('->', a) ? null : branch(view, k + 4);
}

// The named true/false arguments of the call whose ( is at open in a view: { connection: true }.
function flags(view, open) {
  const out = {};
  for (const [a, b] of args(view, open)) {
    const m = /^\s*([\p{L}_][\p{L}\p{Nd}_]*)\s*=\s*(true|false)\s*$/u.exec(view.slice(a, b + 1));
    if (m) out[m[1]] = m[2] === 'true';
  }
  return out;
}

// The && terms of a condition at its top level: { name, want } for a plain flag or !flag, else {}. A
// condition with || at its top level is one unknown term, since || binds looser than &&.
function conjuncts(text) {
  const out = [];
  for (let j = 0, from = 0, depth = 0; j <= text.length; j++) {
    const c = text[j];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (!depth && c === '|' && text[j + 1] === '|') return [{}];
    else if (j === text.length || (!depth && c === '&' && text[j + 1] === '&')) {
      const m = /^\s*(!?)\s*([\p{L}_][\p{L}\p{Nd}_]*)\s*$/u.exec(text.slice(from, j));
      out.push(m ? { name: m[2], want: !m[1] } : {});
      from = j + 2;
      j++;
    }
  }
  return out;
}

// Ranges of a composable's view that do not render with these flags: the branch of an if whose
// condition needs a flag the other way (if (connection && …) with connection = false), and the else
// of an if whose condition is only flags, all as given.
function skipped(view, flags) {
  const out = [];
  if (!Object.keys(flags).length) return out;
  for (const m of view.matchAll(new RegExp(NAME_START + 'if\\s*\\(', 'gu'))) {
    const open = m.index + m[0].length - 1;
    const close = closing(view, open);
    const terms = conjuncts(view.slice(open + 1, close));
    const known = (t) => t.name !== undefined && Object.hasOwn(flags, t.name);
    const then = branch(view, close + 1);
    if (terms.some((t) => known(t) && flags[t.name] !== t.want)) out.push(then);
    else if (terms.every(known)) {
      const otherwise = elseAfter(view, then[1] + 1);
      if (otherwise) out.push(otherwise);
    }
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
  const called = (fn, name) => !callsIn(fn.view, new RegExp(NAME_START + name + '\\s*\\(', 'gu')).next().done;
  // Where each file starts in the joined code: a private function is seen only in its own file.
  const starts = sources.map((s, n) => sources.slice(0, n).reduce((sum, t) => sum + t.length + 1, 0));
  const fileOf = (at) => starts.filter((s) => s <= at).length - 1;
  // The definitions a call to name at offset at with n arguments reaches: the ones in the caller's file
  // when it has any, narrowed to those that take n arguments.
  const targets = (name, at, n) => {
    const all = fns[name] || [];
    const here = all.filter((d) => fileOf(d.at) === fileOf(at));
    const pool = here.length ? here : all;
    const fit = pool.filter((d) => d.min <= n && n <= d.max);
    return fit.length ? fit : pool;
  };
  // How many arguments the call whose ( is at open passes, a trailing lambda on its line included.
  const count = (shape, open) => {
    let k = closing(shape, open) + 1;
    while (shape[k] === ' ' || shape[k] === '\t') k++;
    return args(shape, open).length + (shape[k] === '{' ? 1 : 0);
  };
  const roots = [...view.matchAll(new RegExp(NAME_START + 'Tab\\s*\\.\\s*([A-Za-z]+)\\s*->\\s*(?:\\{\\s*)?([A-Z][A-Za-z0-9]*)\\s*\\(', 'gu'))]
    .map((m) => {
      const open = m.index + m[0].length - 1;
      return { page: m[1], root: m[2], flags: flags(view, open), at: m.index, n: count(view, open) };
    });
  // The composable that holds the Tab.X -> XPage() targets, the innermost function around them. Each of
  // its Tab.X arms must be one of those targets, or Unit: a page gen-search cannot follow stops it.
  const at = roots.length ? roots[0].at : -1;
  const holder = Object.values(fns).flat().filter((fn) => fn.at <= at && at < fn.at + fn.view.length).sort((a, b) => b.at - a.at)[0];
  if (!holder) throw new Error('gen-search: no Tab.X -> XPage(...) targets found');
  for (const m of holder.view.matchAll(new RegExp(NAME_START + 'Tab\\s*\\.\\s*([A-Za-z]+)\\s*(->|,)', 'gu'))) {
    const target = roots.some((r) => r.at === holder.at + m.index);
    const none = m[2] === '->' && /^\s*Unit(?![\p{L}\p{Nd}_])/u.test(holder.view.slice(m.index + m[0].length));
    if (!target && !none) throw new Error(`gen-search: cannot follow the page for Tab.${m[1]}`);
  }
  for (const [label, , owner, call] of ALSO_ON) {
    if ((fns[owner] || []).length !== 1) throw new Error(`gen-search: ${owner} needs exactly one definition`);
    if (!renders(fns[owner][0], call, label)) throw new Error(`gen-search: ${label} is not a ${call} in ${owner}`);
    if (!called(holder, owner)) throw new Error(`gen-search: the pages' composable does not call ${owner}`);
  }
  const seen = new Set(already);
  const out = [];
  const add = (t, page, card) => {
    if (t.includes('{') || t.length > 80 || seen.has(t)) return;
    seen.add(t);
    out.push({ t, page, card });
  };
  for (const { page, root, flags: rootFlags, at: rootAt, n } of roots) {
    const visited = new Set();
    const queue = targets(root, rootAt, n).map((fn) => [fn, rootFlags]);
    if (!queue.length) throw new Error(`gen-search: cannot follow the page for Tab.${page}: no ${root} found`);
    while (queue.length) {
      const [fn, given] = queue.shift();
      const key = fn.at + JSON.stringify(Object.entries(given).sort());
      if (visited.has(key)) continue;
      visited.add(key);
      const shape = fn.view;
      const skip = skipped(shape, given);
      let card = '';
      for (const m of callsIn(shape, new RegExp(NAME_START + '(MacCard|SwitchRow|MacRow)\\s*([({])', 'gu'), skip)) {
        if (m[2] === '{') { if (m[1] === 'MacCard') card = ''; continue; }
        const t = title(fn, m.index + m[0].length, fns[m[1]] && fns[m[1]][0].first);
        if (m[1] === 'MacCard') { card = t === null ? '' : t; if (t !== null) add(t, page, ''); }
        else if (t !== null) add(t, page, card);
      }
      for (const c of callsIn(shape, new RegExp(NAME_START + '([A-Z][A-Za-z0-9]*)\\s*\\(', 'gu'), skip)) {
        const open = c.index + c[0].length - 1;
        for (const d of targets(c[1], fn.at + c.index, count(shape, open))) queue.push([d, flags(shape, open)]);
      }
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
