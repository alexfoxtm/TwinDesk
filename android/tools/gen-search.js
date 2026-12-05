// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Writes android/app/src/main/java/com/twindesk/android/SearchIndex.kt from shared/search-index.js:
// Search's entries for this app (with their pages as MainActivity's Tab names) and its words, so the
// phone finds what the computers find. Run: node android/tools/gen-search.js
// (shared/test/search.js checks it's up to date). Forms it can't read: android/tools/gen-search-limits.md
'use strict';

const fs = require('fs');
const path = require('path');
const S = require('../../shared/search-index.js');

const OUT = path.join(__dirname, '..', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'SearchIndex.kt');
const q = (s) => JSON.stringify(String(s)).replace(/\$/g, '\\$');
const set = (a) => `setOf(${a.map(q).join(', ')})`;

// Every setting on the phone's pages: the cards' titles and their rows' names, found in the app's
// own code. Page's routing, its when (tab) { Tab.X -> XPage(...) … }, gives each page's code, and the
// composables that code calls, and theirs, are followed, so a row is listed under the page it shows
// on (the first, if more than one). A call's named true/false arguments decide the if branches of
// the composable it calls: Overview and Connection both render OverviewPage, with connection = false
// and true, so an if (connection && …) branch is walked only for Connection. A name with a
// {placeholder} (a device's, an app's) isn't a setting to look for. An untitled MacCard, or one whose
// first argument is not a tr("...") literal, clears the current group.
const SRC = path.join(__dirname, '..', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android');
// PeerPage is not a page in the routing: while a phone is connected, Page renders PeerPage instead,
// and its card offers these rows on Overview too. The walk finds the same rows on Connection, in the
// connection doctor.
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

// Kotlin's annotations, labels and function heads, read alike wherever they stand: before a lambda or
// a block, an enum entry, a parameter or a primary constructor, in a header and in a return type. Each
// reader takes a view, or a flat text (its brackets blanked), and an offset in it.
const NAME_AT = /[\p{L}_][\p{L}\p{Nd}_]*/uy;
// A use-site target after an annotation's @: @field:WireName, @get:[…].
const TARGET_AT = /(?:field|file|property|get|set|receiver|param|setparam|delegate|all)\s*:(?!:)/uy;

// The offset past the name at offset k of a text, or -1 when no name starts there.
function nameEnd(text, k) {
  NAME_AT.lastIndex = k;
  return NAME_AT.test(text) ? NAME_AT.lastIndex : -1;
}

// The first offset from k of a text that is not blank.
function skipBlanks(text, k) {
  while (k < text.length && /\s/.test(text[k])) k++;
  return k;
}

// The offset past the type arguments whose < is at offset k of a text (nested ones and brackets
// inside; a > after a - is an arrow's), or -1 when they do not close before a brace, a ; or an =.
function typeArgsEnd(text, k) {
  for (let j = k, depth = 0; j < text.length; j++) {
    const c = text[j];
    if (c === '(' || c === '[') j = closing(text, j);
    else if (c === '<') depth++;
    else if (c === '>' && text[j - 1] !== '-') { if (!--depth) return j + 1; }
    else if ('{};=)]'.includes(c)) return -1;
  }
  return -1;
}

// The offset past the annotation at offset k of a text, or -1 when none starts there: @Name or
// @a.b.Name, each part with type arguments, then its arguments, with a use-site target before the name
// (@field:Name), or a group (@[A B(…)]). Blanks may stand before the type arguments and the arguments,
// as Kotlin reads them, but in a type (inType) a ( after a blank starts a function type instead
// (@Composable () -> Unit).
function annotationEnd(text, k, inType = false) {
  if (text[k] !== '@') return -1;
  let p = k + 1;
  TARGET_AT.lastIndex = p;
  if (TARGET_AT.test(text)) p = skipBlanks(text, TARGET_AT.lastIndex);
  if (text[p] === '[') return closing(text, p) + 1;
  let end = nameEnd(text, p);
  if (end < 0) return -1;
  for (;;) {
    let q = skipBlanks(text, end);
    if (text[q] === '<') {
      const close = typeArgsEnd(text, q);
      if (close < 0) break;
      end = close;
      q = skipBlanks(text, end);
    }
    if (text[q] !== '.' || text[q + 1] === '.') break;
    const next = nameEnd(text, skipBlanks(text, q + 1));
    if (next < 0) break;
    end = next;
  }
  const open = skipBlanks(text, end);
  return text[open] === '(' && (!inType || open === end) ? closing(text, open) + 1 : end;
}

// The offset past the label at offset k of a text (name@), or -1 when none starts there.
function labelEnd(text, k) {
  const end = nameEnd(text, k);
  return end >= 0 && text[end] === '@' ? end + 1 : -1;
}

// The offset past the annotations and the label at offset k of a text, with the blanks after each, as
// they may stand before a lambda or a block (@Composable, @Tag<String>("x"), @[A B], slot@), or k.
function pastMarks(text, k) {
  for (;;) {
    const end = text[k] === '@' ? annotationEnd(text, k) : labelEnd(text, k);
    if (end < 0) return k;
    k = skipBlanks(text, end);
  }
}

// The first offset of the annotations and the label before the { at b in a view, as pastMarks reads
// them forwards, or b. Each mark is found by walking back on its line over its name, qualifiers, type
// arguments and brackets to its @, and is taken only when it reads forwards up to the marks after it.
function marksStart(view, b) {
  for (let start = b; ;) {
    let mark = -1;
    let i = start - 1;
    while (i >= 0 && /\s/.test(view[i])) i--;
    for (let j = i, angle = 0; j >= 0; j--) {
      const c = view[j];
      if (c === ')' || c === ']') {
        j = enclosing(view, j);
        if (j < 0) break;
      } else if (c === '>' && view[j - 1] === '-') {
        if (!angle) break;
        j--;
      } else if (c === '>') angle++;
      else if (c === '<') {
        if (!angle) break;
        angle--;
      } else if (c === '@') {
        if (NAME_CHAR.test(view[j - 1] || '')) {
          let s = j - 1;
          while (s > 0 && NAME_CHAR.test(view[s - 1])) s--;
          if (labelEnd(view, s) === j + 1 && skipBlanks(view, j + 1) === start) mark = s;
        } else {
          const end = annotationEnd(view, j);
          if (end >= 0 && skipBlanks(view, end) === start) mark = j;
        }
        break;
      } else if (!(NAME_CHAR.test(c) || c === '.' || c === ':' || c === ' ' || c === '\t' || (angle && /[\s,?*]/.test(c)))) break;
    }
    if (mark < 0) return start;
    start = mark;
  }
}

// The head of the fun whose keyword ends at offset k of a text: { name, at, open } for a named function
// (fun name(…), fun <T> Receiver.name(…), at being its name's offset), or { name: null, open } for an
// anonymous one (fun (…), or fun Receiver.(…) with a receiver: fun String.(…), fun List<Int>?.(…),
// fun (() -> Unit).(…)), open being the offset of the ( of its parameters; null when no function head
// follows (fun interface).
function funHead(text, k) {
  let p = skipBlanks(text, k);
  if (text[p] === '<') {
    const close = typeArgsEnd(text, p);
    if (close < 0) return null;
    p = skipBlanks(text, close);
  }
  while (text[p] === '@') {
    const end = annotationEnd(text, p, true);
    if (end < 0) return null;
    p = skipBlanks(text, end);
  }
  let end;
  if (text[p] === '(') {
    end = closing(text, p) + 1;
    const q = skipBlanks(text, end);
    if (text[q] !== '.' && text[q] !== '?') return { name: null, open: p };
  } else {
    // Names joined by dots, each with type arguments: the last one, right before the (, is the
    // function's name; a . right before the ( ends the receiver of an anonymous function.
    let start = p;
    end = nameEnd(text, p);
    if (end < 0) return null;
    for (;;) {
      let q = skipBlanks(text, end);
      if (text[q] === '(') return start < 0 ? null : { name: text.slice(start, end), at: start, open: q };
      if (text[q] === '<') {
        const close = typeArgsEnd(text, q);
        if (close < 0) return null;
        end = close;
        start = -1;
        q = skipBlanks(text, end);
      }
      if (text[q] !== '.' || text[q + 1] === '.') break;
      const r = skipBlanks(text, q + 1);
      const next = nameEnd(text, r);
      if (next < 0) break;
      start = r;
      end = next;
    }
  }
  // A receiver's ? marks, then .( for an anonymous function or .name( for a named one.
  for (let q = skipBlanks(text, end); text[q] === '?'; q = skipBlanks(text, end)) end = q + 1;
  const dot = skipBlanks(text, end);
  if (text[dot] !== '.') return null;
  const r = skipBlanks(text, dot + 1);
  if (text[r] === '(') return { name: null, open: r };
  const next = nameEnd(text, r);
  const open = next < 0 ? -1 : skipBlanks(text, next);
  return open >= 0 && text[open] === '(' ? { name: text.slice(r, next), at: r, open } : null;
}

// The offset past the type that starts at offset k of a text, after blanks, or k when none does: its
// annotations, suspend and context(…), then a type in brackets, a function type's parameters or names
// joined by dots, each with type arguments (Map.Entry<K, V>, a receiver before .(…): Int.(Int) -> Int),
// then ? marks and a receiver's .(…) after them or after a type in brackets (String?.() -> Unit,
// (() -> Unit).() -> Unit), then -> and the result's type, or & and a second type. Line breaks may stand
// where Kotlin reads them in a type: around a dot, an arrow or an &, and before ? or type arguments.
function typeEnd(text, k) {
  let p = skipBlanks(text, k);
  for (;;) {
    if (text[p] === '@') {
      const end = annotationEnd(text, p, true);
      if (end < 0) return k;
      p = skipBlanks(text, end);
    } else if (keywordAt(text, p, 'suspend') && /[(@\p{L}_]/u.test(text[skipBlanks(text, p + 7)] || '')) {
      p = skipBlanks(text, p + 7);
    } else if (keywordAt(text, p, 'context') && text[skipBlanks(text, p + 7)] === '(') {
      p = skipBlanks(text, closing(text, skipBlanks(text, p + 7)) + 1);
    } else break;
  }
  let end;
  if (text[p] === '(') end = closing(text, p) + 1;
  else {
    end = nameEnd(text, p);
    if (end < 0) return k;
    for (;;) {
      let q = skipBlanks(text, end);
      if (text[q] === '<') {
        const close = typeArgsEnd(text, q);
        if (close < 0) break;
        end = close;
        q = skipBlanks(text, end);
      }
      if (text[q] !== '.' || text[q + 1] === '.') break;
      const r = skipBlanks(text, q + 1);
      if (text[r] === '(') {
        end = closing(text, r) + 1;
        break;
      }
      const next = nameEnd(text, r);
      if (next < 0) break;
      end = next;
    }
  }
  for (let q = skipBlanks(text, end); text[q] === '?'; q = skipBlanks(text, end)) end = q + 1;
  let q = skipBlanks(text, end);
  if (text[q] === '.' && text[q + 1] !== '.') {
    const r = skipBlanks(text, q + 1);
    if (text[r] === '(') end = closing(text, r) + 1;
  }
  q = skipBlanks(text, end);
  const then = text.startsWith('->', q) ? q + 2 : text[q] === '&' && text[q + 1] !== '&' ? q + 1 : -1;
  if (then < 0) return end;
  const rest = typeEnd(text, then);
  return rest === then ? end : rest;
}

// The offset past the return type after a function's parameters, read from offset k of a text (a : and
// a type, typeEnd: fun(): @Composable () -> Unit), or k itself when no : follows.
function returnTypeEnd(text, k) {
  const p = skipBlanks(text, k);
  return text[p] === ':' && text[p + 1] !== ':' ? typeEnd(text, p + 1) : k;
}

// The offset of the body of the function whose parameters close at offset close of a view: the { of its
// block or the = of its expression body, past its return type and its type constraints (where T :
// CharSequence, T : Comparable<T>), each of which may start a line of its own, as may the body; -1 for a
// function without a body.
function bodyAt(view, close) {
  let p = skipBlanks(view, returnTypeEnd(view, close + 1));
  if (keywordAt(view, p, 'where')) {
    for (p += 5; ; p++) {
      p = skipBlanks(view, p);
      while (view[p] === '@') {
        const end = annotationEnd(view, p);
        if (end < 0) return -1;
        p = skipBlanks(view, end);
      }
      const name = nameEnd(view, p);
      if (name < 0) return -1;
      p = skipBlanks(view, name);
      if (view[p] !== ':' || view[p + 1] === ':') return -1;
      p = skipBlanks(view, typeEnd(view, p + 1));
      if (view[p] !== ',') break;
    }
  }
  return view[p] === '{' || (view[p] === '=' && view[p + 1] !== '=') ? p : -1;
}

// The anonymous functions whose fun keyword lies from offset a to offset b of a view (fun() { … },
// @Composable fun(): Unit = …, fun String.() { … }), as { at, body, end }: the offset of the fun, of
// the { or = of its body, and of its last character. An expression body ends as expressionEnd reads it.
function anonymousFunctions(view, a, b) {
  const out = [];
  for (let at = view.indexOf('fun', a); at >= 0 && at <= b; at = view.indexOf('fun', at + 3)) {
    if (!keywordAt(view, at, 'fun')) continue;
    const head = funHead(view, at + 3);
    if (!head || head.name !== null) continue;
    const body = bodyAt(view, closing(view, head.open));
    if (body < 0) continue;
    out.push({ at, body, end: view[body] === '{' ? closing(view, body) : expressionEnd(view, skipBlanks(view, body + 1)) });
  }
  return out;
}

// A function parameter's text past its annotations and its vararg, noinline and crossinline modifiers,
// whether one of them is vararg, and whether it has a default value (an = outside the brackets of its
// type, where an annotation's arguments may hold one: @Mark(enabled = true)). Such a word followed by
// its : is the parameter's name (vararg: String).
function parameter(text) {
  let k = 0;
  let vararg = false;
  for (;;) {
    k = skipBlanks(text, k);
    if (text[k] === '@') {
      const end = annotationEnd(text, k);
      if (end < 0) break;
      k = end;
      continue;
    }
    const modifier = /^(vararg|noinline|crossinline)(?![\p{L}\p{Nd}_])/u.exec(text.slice(k));
    if (!modifier || text[skipBlanks(text, k + modifier[0].length)] === ':') break;
    vararg ||= modifier[1] === 'vararg';
    k += modifier[0].length;
  }
  const rest = text.slice(k);
  return { rest, vararg, optional: /:[^=]*=/.test(flat(rest, 0, rest.length)) };
}

// Whether the name at offset at in a view is called there: not an annotation (@Name), not a label
// after return, break, continue, this or super, not a callable reference (::Name), and not a function
// declaration (fun Name(, fun Type.Name(, fun <T> Name(), as funHead reads one). A label in front,
// label@Name(), still calls it.
function callee(view, at) {
  const before = view.slice(Math.max(0, at - 200), at);
  const label = /(?:^|[^\p{L}\p{Nd}_])([\p{L}\p{Nd}_]*)@$/u.exec(before);
  if (label) return label[1] !== '' && !JUMPS.has(label[1]);
  if (/::\s*$/.test(before)) return false;
  const fun = [...before.matchAll(/(?:^|[^\p{L}\p{Nd}_])fun(?![\p{L}\p{Nd}_])/gu)].pop();
  return !fun || funHead(view, at - before.length + fun.index + fun[0].length)?.at !== at;
}

// Whether the name at offset at in a view follows a receiver (x.Name, x?.Name), with blanks or a line
// break allowed between the dot and the name.
function receiverBefore(view, at) {
  let k = at - 1;
  while (k >= 0 && /\s/.test(view[k])) k--;
  return view[k] === '.';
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

// Where the value of the val or var whose name ends at i in a view starts (past its = or by), or -1 when
// it has none. Its type may run over lines inside brackets (a function type's parameters, type
// arguments), after a line that ends in -> or in the type's colon, and up to an = or by that starts the
// next line.
function valueStart(view, i) {
  let k = i;
  while (k < view.length && /\s/.test(view[k])) k++;
  if (view[k] === ':' && view[k + 1] !== ':') {
    const type = ++k;
    for (let depth = 0; k < view.length; k++) {
      const c = view[k];
      if (c === '(' || c === '[' || c === '<') depth++;
      else if (c === ')' || c === ']' || (c === '>' && view[k - 1] !== '-')) { if (!depth) return -1; depth--; }
      else if (depth) continue;
      else if (c === '=' || c === '{' || c === '}' || c === ';' || keywordAt(view, k, 'by')) break;
      else if (isBreak(c)) {
        let p = k - 1;
        while (p >= type && /\s/.test(view[p])) p--;
        let n = k;
        while (n < view.length && /\s/.test(view[n])) n++;
        const onward = p < type || (view[p] === '>' && view[p - 1] === '-');
        if (!onward && !(view[n] === '=' && view[n + 1] !== '=') && !keywordAt(view, n, 'by')) return -1;
      }
    }
  }
  if (view[k] === '=' && view[k + 1] !== '=') return k + 1;
  return keywordAt(view, k, 'by') ? k + 2 : -1;
}

// The last offset of the if, when or try expression at k in a view, with its else, its entries, or its
// catch and finally blocks, any of which may start on a later line.
function eagerEnd(view, k) {
  const blanks = (p) => { while (p < view.length && /\s/.test(view[p])) p++; return p; };
  if (keywordAt(view, k, 'if')) return branch(view, k)[1];
  const when = keywordAt(view, k, 'when');
  let p = blanks(k + (when ? 4 : 3));
  if (when && view[p] === '(') p = blanks(closing(view, p) + 1);
  if (view[p] !== '{') return expressionEnd(view, k);
  let end = closing(view, p);
  while (!when) {
    p = blanks(end + 1);
    if (keywordAt(view, p, 'catch')) {
      p = blanks(p + 5);
      if (view[p] === '(') p = blanks(closing(view, p) + 1);
    } else if (keywordAt(view, p, 'finally')) p = blanks(p + 7);
    else break;
    if (view[p] !== '{') break;
    end = closing(view, p);
  }
  return end;
}

// Whether the { at open in a view, or the anonymous function whose fun is at open, inside the when, if
// or try value that starts at offset k (with any brackets, annotations or label in front of it), starts
// a lambda that stays in that value's result instead of running.
// A { after an if's ), else, try, catch (…), finally or a when entry's -> opens a block, annotated or
// labeled too. A { right after a call, or on the line after its ), is that call's trailing lambda, which
// runs. Any other { starts a lambda, with any annotations or label in front of it (@Composable { … },
// slot@{ … }). An anonymous function is a lambda too, from its annotations: the { of its body, or its
// fun when the body is an expression (fun() = …). movableContentOf's content and lazy's initializer
// (qualified, in brackets or named too) go where the call's result goes: the content runs where that
// result is called, the initializer where the Lazy's value is read (a delegated val's name, x.value).
// The lambda stays in the result only when Kotlin hands it on there, through each step out:
// - a statement of a block of the value, or of an if, when or try inside it
// - the right side of a ?:, or brackets that only group
// - a braceless branch of such an if or when
// - the statements of the trailing lambda of remember, rememberSaveable, run, let, with or key, which
//   go where the call's result goes
// Statements in other lambdas (Column { … }), loops and when conditions count as in the result too. A
// lambda that goes into an assignment, a call's arguments, an operator, a return, a member call
// (….let { … }, also on the next line) or a call where it stands ({ … }()) runs; !!, also, apply,
// takeIf and takeUnless hand it on. A member call after an if, when or try that ends in a block takes
// the whole expression; after a braceless else or an else if it takes that branch.
// A statement starts after the { of a block or lambda, after a ; or a lambda's ->, and on a new line
// unless the line before ends in a keyword or header that takes a block (else, try, if (…), catch (…)),
// or in an operator or punctuation the expression goes on past.
function lambdaValue(view, open, k) {
  const back = (i) => { while (i >= 0 && /\s/.test(view[i])) i--; return i; };
  const nameStart = (i) => { while (i >= 0 && (NAME_CHAR.test(view[i]) || view[i] === '.')) i--; return i + 1; };
  const word = (i) => view.slice(nameStart(i), i + 1);
  const broken = (a, b) => /[\r\n]/.test(view.slice(a + 1, b));
  const arrow = (i) => view[i] === '>' && view[i - 1] === '-';
  // The keyword of the header whose ( is at p (if, while, for, when or catch), or ''.
  const header = (p) => { const w = word(back(p - 1)); return ['if', 'while', 'for', 'when', 'catch'].includes(w) ? w : ''; };
  // Whether the ( at p opens an expression in brackets, not a call's arguments or a header's condition.
  // A ( on a new line after a statement's end starts the next statement.
  const grouping = (p) => {
    const q = back(p - 1);
    if (arrow(q) || (broken(q, p) && ends(q))) return true;
    if (NAME_CHAR.test(view[q] || '')) return ['return', 'else', 'throw', 'in', 'is', 'as'].includes(word(q));
    if (view[q] === ')') return header(enclosing(view, q)) !== '';
    return !']}>'.includes(view[q]) && !(view[q] === '!' && view[q - 1] === '!');
  };
  // Whether a statement ends with the token whose last character is at i, when a line break follows.
  const ends = (i) => {
    const c = view[i];
    if (c === ')') return header(enclosing(view, i)) === '';
    if ('}]"\'?'.includes(c)) return true;
    if (c === '>') return !arrow(i);
    if (c === '!' || c === '+' || c === '-') return view[i - 1] === c;
    return NAME_CHAR.test(c || '') && !['else', 'try', 'finally', 'do', 'when', 'object', 'init', 'in', 'is', 'as'].includes(word(i));
  };
  // The < that opens the type arguments whose > is at i, or -1.
  const typeOpen = (i) => {
    for (let j = i, depth = 0; j >= 0; j--) {
      if (view[j] === '>' && !arrow(j)) depth++;
      else if (view[j] === '<' && !--depth) return j;
      else if ('{};='.includes(view[j])) return -1;
    }
    return -1;
  };
  // The name of the function called by the call whose last offset before its arguments or lambda is
  // at i, without its receiver.
  const callee = (i) => {
    if (view[i] === ')') i = back(enclosing(view, i) - 1);
    if (view[i] === '>' && !arrow(i) && typeOpen(i) >= 0) i = back(typeOpen(i) - 1);
    return word(i).split('.').pop();
  };
  const factory = (i) => /^(?:movableContent(?:WithReceiver)?Of|lazy)$/.test(callee(i));
  // The start of the if whose else starts at e, of the try whose catch or finally starts at e, and of
  // the when whose entries' { is at o, or -1.
  // A then branch is a block right after the if's header, or an expression back to that header, which
  // may end in a lambda's } (if (c) movableContentOf { … } else …).
  const ifAt = (e) => {
    let t = back(e - 1);
    if (view[t] === ';') t = back(t - 1);
    for (let i = t; i >= 0;) {
      if (')]}'.includes(view[i])) {
        const o = enclosing(view, i);
        const h = view[i] === '}' ? front(o)[1] : -1;
        if (view[h] === ')' && header(enclosing(view, h)) === 'if') return nameStart(back(enclosing(view, h) - 1));
        if (view[i] === ')' && header(o) === 'if') return nameStart(back(o - 1));
        i = back(o - 1);
      } else if ('([{;,'.includes(view[i])) return -1;
      else i = back(i - 1);
    }
    return -1;
  };
  const tryAt = (e) => {
    for (let t = back(e - 1); view[t] === '}';) {
      const h = back(enclosing(view, t) - 1);
      if (word(h) === 'try') return nameStart(h);
      if (view[h] !== ')' || header(enclosing(view, h)) !== 'catch') return -1;
      t = back(nameStart(back(enclosing(view, h) - 1)) - 1);
    }
    return -1;
  };
  const whenAt = (o) => {
    let t = back(o - 1);
    if (view[t] === ')') t = back(enclosing(view, t) - 1);
    return word(t) === 'when' ? nameStart(t) : -1;
  };
  // The first offset of the { at b with the annotations and label in front of it, and the last offset
  // of the token before those.
  function front(b) {
    const start = marksStart(view, b);
    return [start, back(start - 1)];
  }
  // The start of the anonymous function whose body is the { at b, with its annotations (fun() { … },
  // @Composable fun(): Unit { … }, fun String.() { … }), or -1. A function's head is short, so its fun
  // is looked for in the few hundred characters before the {.
  const anonymous = (b) => {
    const fn = anonymousFunctions(view, Math.max(0, b - 600), b).find((f) => f.body === b);
    return fn ? marksStart(view, fn.at) : -1;
  };
  // What the { at b opens: ['block', the start of its if, when or try, or -1 for a loop's, a when's
  // entries or another body], ['call', the call's last offset before the {], or ['lambda', its start].
  // An anonymous function's body counts as a lambda: the function is a value, like a lambda.
  const kind = (b) => {
    const fun = anonymous(b);
    if (fun >= 0) return ['lambda', fun];
    const [start, t] = front(b);
    const c = view[t];
    const line = broken(t, start);
    if (arrow(t)) {
      const around = enclosing(view, t - 1);
      return view[around] === '{' && opensWhen(view, around) ? ['block', whenAt(around)] : ['lambda', start];
    }
    if (c === ')') {
      const o = enclosing(view, t);
      const h = header(o);
      if (h === 'if') return ['block', nameStart(back(o - 1))];
      if (h === 'catch') return ['block', tryAt(nameStart(back(o - 1)))];
      if (h) return ['block', -1];
      return line && grouping(o) ? ['lambda', start] : ['call', t];
    }
    if (NAME_CHAR.test(c || '')) {
      const w = word(t);
      if (w === 'else') return ['block', ifAt(nameStart(t))];
      if (w === 'try') return ['block', nameStart(t)];
      if (w === 'finally') return ['block', tryAt(nameStart(t))];
      if (['do', 'when', 'object', 'init'].includes(w)) return ['block', -1];
      return line || ['in', 'is', 'as', 'return', 'throw'].includes(w) ? ['lambda', start] : ['call', t];
    }
    return c === '>' && !line ? ['call', t] : ['lambda', start];
  };
  // The first offset of the expression whose last character is at i: back past names, literals,
  // brackets and operators, to a ; , = -> or : , an opening bracket around it, a header's ), else,
  // return or throw, or a line break that ends a statement (unless the next line starts with ., ?.,
  // ?:, && or ||).
  const exprStart = (i) => {
    let start = i + 1;
    for (i = back(i); i >= 0; i = back(i)) {
      const c = view[i];
      if (broken(i, start) && ends(i) && !/^(?:\.(?!\.)|\?[.:]|&&|\|\|)/.test(view.slice(start, start + 2))) break;
      if (')]}'.includes(c)) {
        const o = enclosing(view, i);
        if (c === ')' && header(o)) break;
        start = o;
        i = o - 1;
      } else if (NAME_CHAR.test(c)) {
        const s = nameStart(i);
        if (['else', 'return', 'throw', 'val', 'var'].includes(view.slice(s, i + 1))) break;
        start = s;
        i = s - 1;
      } else if (c === '=') {
        let j = i;
        while (view[j - 1] === '=') j--;
        if (j === i && !'!<>'.includes(view[j - 1] || ' ')) break;
        if ('!<>'.includes(view[j - 1] || ' ')) j--;
        start = j;
        i = j - 1;
      } else if (',;([{'.includes(c) || arrow(i) || (c === ':' && view[i - 1] !== '?' && view[i - 1] !== ':' && view[i + 1] !== ':')) break;
      else {
        start = i;
        i--;
      }
    }
    return start;
  };
  // The > that closes the type arguments whose < is at i, or -1.
  const typeClose = (i) => {
    for (let j = i, depth = 0; j < view.length; j++) {
      if (view[j] === '<') depth++;
      else if (view[j] === '>' && !arrow(j) && !--depth) return j;
      else if ('{};='.includes(view[j])) return -1;
    }
    return -1;
  };
  // Whether the result of the expression that ends at end goes on into a member call (.let { … },
  // ?.invoke(), also from the next line) or a call where it stands (…() on the same line), past any !!,
  // also, apply, takeIf and takeUnless, which hand it on (with type arguments, arguments, and a trailing
  // lambda that may carry a label or annotations).
  const consumed = (end) => {
    for (;;) {
      let q = end + 1;
      while (/[ \t]/.test(view[q] || '')) q++;
      if (view[q] === '(') return true;
      if (view[q] === '!' && view[q + 1] === '!') { end = q + 1; continue; }
      while (/\s/.test(view[q] || '')) q++;
      if (view[q] === '?' && view[q + 1] === '.') q++;
      if (view[q] !== '.' || view[q + 1] === '.') return false;
      for (q++; /\s/.test(view[q] || ''); q++);
      let n = q;
      while (NAME_CHAR.test(view[n] || '')) n++;
      if (!['also', 'apply', 'takeIf', 'takeUnless'].includes(view.slice(q, n))) return true;
      end = n - 1;
      for (q = n; /[ \t]/.test(view[q] || ''); q++);
      if (view[q] === '<' && typeClose(q) >= 0) { end = typeClose(q); for (q = end + 1; /[ \t]/.test(view[q] || ''); q++); }
      if (view[q] === '(') { end = closing(view, q); for (q = end + 1; /\s/.test(view[q] || ''); q++); }
      q = pastMarks(view, q);
      if (view[q] === '{') end = closing(view, q);
    }
  };
  // The } that ends the if, when or try at s when a member call after it takes the whole expression (a
  // when's entries, a try's last block, an if's else block), or -1.
  const tail = (s) => {
    if (keywordAt(view, s, 'if')) {
      let p = s + 2;
      while (/\s/.test(view[p] || '')) p++;
      const other = view[p] === '(' ? elseAfter(view, branch(view, closing(view, p) + 1)[1] + 1) : null;
      return other && view[other[0]] === '{' ? other[1] : -1;
    }
    const e = eagerEnd(view, s);
    return view[e] === '}' ? e : -1;
  };
  // Whether the expression from p to end (or of unknown end, -1) goes on into the value's result, step
  // by step outwards. A result that goes into a member call goes there instead, the value's own too.
  const flows = (p, end) => {
    for (;;) {
      if (end >= 0 && consumed(end)) return false;
      // An expression's annotations and label belong to it (@Suppress("X") if …, check@ when …).
      p = marksStart(view, p);
      if (p <= k) return true;
      const t = back(p - 1);
      const c = view[t];
      let block;
      if (c === '{') block = t;
      else if (c === ';') block = enclosing(view, p);
      else if (arrow(t)) {
        const around = enclosing(view, t - 1);
        if (view[around] === '{' && opensWhen(view, around)) { p = whenAt(around); if (p < 0) return true; end = tail(p); continue; }
        block = around;
      } else if (c === ':' && view[t - 1] === '?') { p = exprStart(t - 2); continue; }
      else if (c === '(') { if (!grouping(t)) return false; p = t; end = closing(view, t); continue; }
      else if (c === ')' && header(enclosing(view, t)) === 'if') { p = nameStart(back(enclosing(view, t) - 1)); end = tail(p); continue; }
      else if (NAME_CHAR.test(c || '') && word(t) === 'else') { p = ifAt(nameStart(t)); if (p < 0) return true; end = tail(p); continue; }
      else if (broken(t, p) && ends(t)) block = enclosing(view, p);
      else return false;
      if (view[block] !== '{') return false;
      const [what, at] = kind(block);
      if (what === 'lambda' || at < 0 || (what === 'call' && !['remember', 'rememberSaveable', 'run', 'let', 'with', 'key'].includes(callee(at)))) return true;
      p = what === 'block' ? at : exprStart(at);
      end = what === 'block' ? tail(at) : closing(view, block);
    }
  };
  if (view[open] !== '{') return flows(marksStart(view, open), anonymousFunctions(view, open, open)[0].end);
  const [what, at] = kind(open);
  if (what === 'call') return factory(at) && flows(exprStart(at), closing(view, open));
  if (what === 'block') return false;
  const o = enclosing(view, at);
  if (view[o] === '(' && /^\s*(?:[\p{L}_][\p{L}\p{Nd}_]*\s*=\s*)?$/u.test(view.slice(o + 1, at)) && factory(back(o - 1))) return flows(exprStart(closing(view, o)), closing(view, o));
  return flows(at, closing(view, open));
}

// Ranges of a function's view holding local content that does not run. A val or var whose value (after
// = or by) has a lambda in it (val row = @Composable { … }, or remember { … } around one), or an
// anonymous function (val row = fun() = MacRow(…)), runs where its name is used, so it runs only when the name is used somewhere that runs itself: outside the skip
// ranges and outside other content that does not run. A value that is a when, an if or a try, also in
// brackets ((if (c) { … } else null)?.let { … }) or after annotations (@Suppress("X") if …), runs at
// once, since its braces are blocks of code;
// only a lambda in it that stays a value (if (c) { { … } } else null) runs where the name is used,
// unless it lies in the value of a val or var declared inside, which has it instead. A named argument's label (Column(content = …)), an assignment, a callable
// reference (Tab::title) and a member (x.content) are not uses; a call after a receiver
// (this.content()) is, since it may run a local with a receiver type.
function deadContent(view, skip) {
  const re = new RegExp(NAME_START + '(?:val|var)\\s+([\\p{L}_][\\p{L}\\p{Nd}_]*)', 'gu');
  const values = [];
  for (const m of view.matchAll(re)) {
    let k = valueStart(view, m.index + m[0].length);
    if (k < 0) continue;
    while (k < view.length && /\s/.test(view[k])) k++;
    // Past brackets that only group and an expression's annotations and label, in any order
    // (@Suppress("DEPRECATION") if (…) …), to the if, when or try that runs at once.
    let e = k;
    for (let past = -1; past !== e;) {
      past = e;
      while (view[e] === '(') for (e++; /\s/.test(view[e] || ''); e++);
      e = pastMarks(view, e);
    }
    const eager = ['when', 'if', 'try'].some((word) => keywordAt(view, e, word));
    let last = eager ? Math.max(expressionEnd(view, k), eagerEnd(view, e)) : expressionEnd(view, k);
    // An anonymous function's expression body may start on the next line (fun() =\n …).
    const funs = anonymousFunctions(view, k, last);
    for (const f of funs) last = Math.max(last, f.end);
    values.push({ m, k, eager, last, funs });
  }
  let dead = [];
  for (const { m, k, eager, last, funs } of values) {
    if (!view.slice(k, last + 1).includes('{') && !funs.length) continue;
    const use = new RegExp(NAME_START + '(?<!::)(?:(?<!\\.)' + m[1] + '(?![\\p{L}\\p{Nd}_])(?!\\s*=(?!=))|' + m[1] + '(?=\\s*[({]))', 'gu');
    const uses = [...view.matchAll(use)].map((u) => u.index).filter((u) => u < m.index || u > last);
    if (!eager) { dead.push({ range: [m.index, last], uses }); continue; }
    const nested = values.filter((v) => v.m.index > k && v.m.index <= last).map((v) => [v.k, v.last]);
    for (let o = view.indexOf('{', k); o >= 0 && o <= last; o = view.indexOf('{', o + 1)) {
      if (!nested.some(([a, b]) => o >= a && o <= b) && lambdaValue(view, o, k)) dead.push({ range: [o, closing(view, o)], uses });
    }
    // An anonymous function with an expression body has no { of its own: its fun stands for it.
    for (const f of funs) {
      if (view[f.body] === '=' && !nested.some(([a, b]) => f.at >= a && f.at <= b) && lambdaValue(view, f.at, k)) dead.push({ range: [f.at, f.end], uses });
    }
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
// the skip ranges, outside local content that does not run, and outside the apart ranges (the bodies
// of functions declared inside, which run where they are called). A line break before the bracket
// means no call: Kotlin ends the expression there at statement level. Inside brackets or a when
// condition Kotlin reads on, and such a call is missed.
function* callsIn(view, re, skip = [], apart = []) {
  const gone = skip.concat(deadContent(view, skip), apart);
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

// The title of call(tr("..."), …) at i, just past its (: its first argument, or the argument named as
// the first parameter of a definition the call reaches (one of names: MacCard(title = tr("..."))), when
// that tr() call is the whole argument; else null.
function title(fn, i, names = []) {
  const whole = (k) => {
    const arg = trArg(fn.code, fn.view, k);
    return arg && (fn.view[arg.next] === ',' || fn.view[arg.next] === ')') ? arg.title : null;
  };
  const positional = whole(i);
  if (positional !== null) return positional;
  for (const [a, b] of args(fn.view, i - 1)) {
    const named = /^\s*([\p{L}_][\p{L}\p{Nd}_]*)\s*=(?!=)/u.exec(fn.view.slice(a, b + 1));
    if (named && names.includes(named[1])) return whole(a + named[0].length);
  }
  return null;
}

// The arguments of the call whose ( is at open in a view, or with declaration the parameters of the
// function declared there, as [first, last] offsets, blank ones left out. A < right after a name opens
// type arguments (listOf<String, Int>()), and so does any < in a parameter's type, before its default
// value, so the commas in Map<String, Boolean> do not split. A > after a - is an arrow's.
function args(view, open, declaration = false) {
  const close = closing(view, open);
  const out = [];
  for (let j = open + 1, from = j, depth = 0, angle = 0, value = !declaration; j <= close; j++) {
    const c = view[j];
    if (j === close || (!depth && !angle && c === ',')) {
      if (/\S/.test(view.slice(from, j))) out.push([from, j - 1]);
      from = j + 1;
      value = !declaration;
    } else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (depth) continue;
    else if (c === '=') value = true;
    else if (c === '<' && (!value || NAME_CHAR.test(view[j - 1]))) angle++;
    else if (c === '>' && angle && view[j - 1] !== '-') angle--;
  }
  return out;
}

// Whether a function calls call(tr("label"), …) outside the apart ranges, a call as callsIn reads one.
function renders(fn, call, label, apart = []) {
  if (!fn) return false;
  for (const m of callsIn(fn.view, new RegExp(NAME_START + call + '\\s*\\(', 'gu'), [], apart)) if (title(fn, m.index + m[0].length) === label) return true;
  return false;
}

// Kotlin's functions by name, each name's definitions in file order. A definition has its body as code
// and as view (matched on the view: a { block } that may open on a later line than the header, or the
// expression after =), where the body starts, whether it is private (seen only from its own file), the
// braces it is declared in (a class's or object's body, or a block of code, for a local function; null
// at the top level) and whether they are a block, where its fun keyword stands, a companion member's own
// braces, its first parameter's name, and how many arguments it takes (min to max).
function functions(code, view) {
  const out = Object.create(null);
  // Each named function's fun keyword (index), name, and the ( of its parameters (open), as funHead
  // reads them.
  const matches = [];
  for (const m of view.matchAll(new RegExp(NAME_START + 'fun(?![\\p{L}\\p{Nd}_])', 'gu'))) {
    const head = funHead(view, m.index + 3);
    if (head && head.name !== null) matches.push({ index: m.index, name: head.name, open: head.open });
  }
  // The innermost bracket open at each definition, in one pass over the view.
  const within = [];
  for (let j = 0, next = 0, stack = []; next < matches.length; j++) {
    while (next < matches.length && matches[next].index === j) within[next++] = stack.length ? stack[stack.length - 1] : -1;
    if ('([{'.includes(view[j])) stack.push(j);
    else if (')]}'.includes(view[j])) stack.pop();
  }
  const ends = new Map();
  for (const [n, m] of matches.entries()) {
    let around = within[n];
    // A companion object's members are seen from the class around it too (its own braces are kept for
    // ranking: the class's own members come first).
    let companion = null;
    if (around >= 0 && companionBody(view, around)) {
      companion = [around, closing(view, around)];
      around = enclosing(view, around);
    }
    if (around >= 0 && !ends.has(around)) ends.set(around, closing(view, around));
    const open = m.open;
    let i = bodyAt(view, closing(view, open));
    if (i < 0) continue;
    let end;
    if (view[i] === '=') {
      i++;
      while (i < view.length && /\s/.test(view[i])) i++;
      end = expressionEnd(view, i);
    } else {
      end = closing(view, i);
    }
    const params = args(view, open, true).map(([a, b]) => view.slice(a, b + 1));
    const read = params.map(parameter);
    const vararg = read.some((p) => p.vararg);
    const first = /^([\p{L}_][\p{L}\p{Nd}_]*)\s*:/u.exec(read.length ? read[0].rest : '');
    let line = m.index;
    while (line > 0 && !isBreak(view[line - 1])) line--;
    (out[m.name] ||= []).push({
      code: code.slice(i, end + 1), view: view.slice(i, end + 1), at: i, hidden: /(?:^|\s)private\s/.test(view.slice(line, m.index)),
      scope: around >= 0 ? [around, ends.get(around)] : null, block: around >= 0 && !classBody(view, around), header: m.index,
      companion, first: first && first[1],
      min: read.filter((p) => !p.optional && !p.vararg).length, max: vararg ? Infinity : params.length,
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

// The parts of text between its top-level op operators (||, && or ,), outside brackets.
function split(text, op) {
  const out = [];
  let from = 0;
  for (let j = 0, depth = 0; j < text.length; j++) {
    const c = text[j];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (!depth && text.startsWith(op, j)) {
      out.push(text.slice(from, j));
      from = j + op.length;
      j = from - 1;
    }
  }
  out.push(text.slice(from));
  return out;
}

// The value of a condition with these flags: true, false, or undefined when it depends on anything
// else. It reads ||, &&, == and != between flags, true, false, ! and parentheses, as Kotlin binds
// them. === and !== compare identity and are not read, and neither is an if expression outside
// brackets, whose else takes everything after it.
function evaluate(text, flags) {
  const t = text.trim();
  for (let j = 0, depth = 0; j < t.length; j++) {
    if ('([{'.includes(t[j])) depth++;
    else if (')]}'.includes(t[j])) depth--;
    else if (!depth && keywordAt(t, j, 'if')) return undefined;
  }
  for (const [op, decides] of [['||', true], ['&&', false]]) {
    const parts = split(t, op);
    if (parts.length === 1) continue;
    const values = parts.map((p) => evaluate(p, flags));
    if (values.includes(decides)) return decides;
    return values.every((v) => v === !decides) ? !decides : undefined;
  }
  let eq = -1;
  for (let j = 0, depth = 0; j < t.length; j++) {
    const c = t[j];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (!depth && (c === '=' || c === '!') && t[j + 1] === '=') {
      if (t[j + 2] === '=' || eq >= 0) return undefined;
      eq = j++;
    }
  }
  if (eq >= 0) {
    const a = evaluate(t.slice(0, eq), flags);
    const b = evaluate(t.slice(eq + 2), flags);
    return a === undefined || b === undefined ? undefined : (a === b) === (t[eq] === '=');
  }
  if (t[0] === '!') {
    const v = evaluate(t.slice(1), flags);
    return v === undefined ? undefined : !v;
  }
  if (t[0] === '(' && closing(t, 0) === t.length - 1) return evaluate(t.slice(1, -1), flags);
  if (t === 'true' || t === 'false') return t === 'true';
  return Object.hasOwn(flags, t) ? flags[t] : undefined;
}

// Ranges of a composable's view that do not render with these flags: the branch of each if that its
// condition rules out, the then branch when the condition is false and the else branch when it is true.
function skipped(view, flags) {
  const out = [];
  for (const m of view.matchAll(new RegExp(NAME_START + 'if\\s*\\(', 'gu'))) {
    const open = m.index + m[0].length - 1;
    const close = closing(view, open);
    const value = evaluate(view.slice(open + 1, close), flags);
    if (value === undefined) continue;
    const then = branch(view, close + 1);
    const ruled = value ? elseAfter(view, then[1] + 1) : then;
    if (ruled) out.push(ruled);
  }
  return out;
}

// The bracket left open before offset i in a view, or -1.
function enclosing(view, i) {
  for (let j = i - 1, depth = 0; j >= 0; j--) {
    if (')]}'.includes(view[j])) depth++;
    else if ('([{'.includes(view[j]) && !depth--) return j;
  }
  return -1;
}

// Whether the { at open in a view opens a when: when { or when (subject) {.
function opensWhen(view, open) {
  const back = (k) => { while (k >= 0 && /\s/.test(view[k])) k--; return k; };
  let k = back(open - 1);
  if (view[k] === ')') k = back(enclosing(view, k) - 1);
  return k >= 3 && keywordAt(view, k - 3, 'when');
}

// A line ending in one of these goes on to the next line: :, ,, ., =, && or ||, the by of a delegation, a
// companion modifier, an else before its branch, or the where before type constraints. Kotlin ends no
// statement on an =, so a value or a body may start the next line, with its label or annotations first
// (by fun(): () -> String =\n    content@{ … }).
const LINE_GOES_ON = /(?:[:,.&|=]|(?:^|[^\p{L}\p{Nd}_])(?:by|companion|else|where))$/u;
// The keyword of a class, object or interface at the end of a line. Kotlin takes a name that starts the
// next line as its name, a soft keyword or a modifier too, but not a hard keyword or an annotation.
const NAMED_NEXT = /(?:^|[^\p{L}\p{Nd}_.:])(?:object|class|interface)$/u;
const HARD_KEYWORD = /^(?:as|break|class|continue|do|else|false|for|fun|if|in|interface|is|null|object|package|return|super|this|throw|true|try|typealias|typeof|val|var|when|while)(?![\p{L}\p{Nd}_])/u;
// The keywords of a member declaration in a header's text: a function, a property or a type alias.
const DECLARING = /(?:^|[^\p{L}\p{Nd}_.])(val|var|typealias|fun)(?![\p{L}\p{Nd}_])/gu;
// A modifier that may stand before a primary constructor's keyword.
const CONSTRUCTOR_MODIFIER = /(?:public|private|protected|internal|actual|expect)(?![\p{L}\p{Nd}_])/uy;
// A line starting with one of these goes on from the line before, as Kotlin reads a header: :, ,, a
// member access (. or ?.), ?:, && or ||, a brace (a body or block on a line of its own), or as, by,
// where, else, catch or finally.
const GOES_ON_LINE = /^(?::|,|\.(?![.\d])|\?[.:]|&&|\|\||\{|(?:as|by|where|else|catch|finally)(?![\p{L}\p{Nd}_]))/u;
// What a header can go on with after a } it holds: nothing more before the brace, a member access, ?:,
// !!, a call, a comma before the next supertype or enum entry, as, else, catch, finally or where.
const AFTER_BLOCK = /^\s*(?:$|[.,(]|\?[.:]|!!|(?:as|else|catch|finally|where)(?![\p{L}\p{Nd}_]))/u;
// companion object, as a pair of words.
const COMPANION = /(?:^|[^\p{L}\p{Nd}_])companion\s+object(?![\p{L}\p{Nd}_])/u;

// The text of a view from from to to, with what its brackets and braces hold blanked out.
function flat(view, from, to) {
  let out = '';
  for (let i = from, depth = 0; i < to; i++) {
    if (')]}'.includes(view[i])) depth--;
    out += depth ? ' ' : view[i];
    if ('([{'.includes(view[i])) depth++;
  }
  return out;
}

// Whether the ) at p in a view closes the condition or subject of an if, when, catch, while or for, whose
// branch or block can start on the next line.
function headerParen(view, p) {
  if (view[p] !== ')') return false;
  let k = enclosing(view, p) - 1;
  if (k < -1) return false;
  while (k >= 0 && /\s/.test(view[k])) k--;
  return /(?:^|[^\p{L}\p{Nd}_.])(?:if|when|catch|while|for)$/u.test(view.slice(Math.max(0, k - 5), k + 1));
}

// Whether the text of a view before offset e ends with the keyword of words (a regular expression's
// alternatives), a declaration's name and its type parameters, which may wrap: class Rows,
// class Rows<T : Comparable<T>>, class Rows<\n    T,\n>.
function declaredNameEnd(view, e, words) {
  let k = e - 1;
  while (k >= 0 && /\s/.test(view[k])) k--;
  if (view[k] === '>' && view[k - 1] !== '-') {
    for (let depth = 0; ; k--) {
      if (k < 0 || '{};='.includes(view[k])) return false;
      if (view[k] === ')' || view[k] === ']') k = enclosing(view, k);
      else if (view[k] === '>' && view[k - 1] !== '-') depth++;
      else if (view[k] === '<' && !--depth) break;
    }
    for (k--; k >= 0 && /\s/.test(view[k]); k--);
  }
  let s = k + 1;
  while (s > 0 && NAME_CHAR.test(view[s - 1])) s--;
  return s <= k && new RegExp(`(?:^|[^\\p{L}\\p{Nd}_.])(?:${words})\\s+$`, 'u').test(view.slice(Math.max(0, s - 20), s));
}

// Whether the line after the break at j in a view goes on with the class header before it, whose last
// character is at p: its type parameters after its name (class Rows\n<T>), or its primary constructor,
// as the constructor keyword after any modifiers and annotations (@Inject internal constructor(…)) or as
// the ( of its parameters right after the constructor keyword or after the class's name and type
// parameters.
function classHeaderNext(view, p, j) {
  let k = skipBlanks(view, j + 1);
  if (view[k] === '<') return declaredNameEnd(view, p + 1, 'class|interface');
  if (view[k] === '(') {
    return /(?:^|[^\p{L}\p{Nd}_.])constructor$/u.test(view.slice(Math.max(0, p - 12), p + 1)) || declaredNameEnd(view, p + 1, 'class');
  }
  for (;;) {
    if (view[k] === '@') {
      const end = annotationEnd(view, k);
      if (end < 0) return false;
      k = skipBlanks(view, end);
      continue;
    }
    CONSTRUCTOR_MODIFIER.lastIndex = k;
    if (!CONSTRUCTOR_MODIFIER.test(view)) return keywordAt(view, k, 'constructor');
    k = skipBlanks(view, CONSTRUCTOR_MODIFIER.lastIndex);
  }
}

// The header of the bracket at open in a view (a { or a (), with what its brackets and braces hold
// blanked out. It runs back from the bracket (or from the line before, for one on a line of its own)
// past brackets and type arguments opened on earlier lines, past a line break that Kotlin reads a header
// across (LINE_GOES_ON, GOES_ON_LINE, the ) of an if's, a when's or a catch's condition, a name after
// NAMED_NEXT, or a class's type parameters or primary constructor on a line of its own, classHeaderNext),
// and past
// braces it holds that close before something it goes on with (AFTER_BLOCK): an earlier block of an if
// or a try, a lambda, an object expression or a when in a delegation, an earlier enum entry. braceOwner()
// reads which keyword the bracket belongs to.
function braceHeader(view, open) {
  let j = open - 1;
  while (j >= 0 && /\s/.test(view[j])) j--;
  const end = j + 1;
  for (let depth = 0, angle = 0, mark = end; j >= 0; j--) {
    const c = view[j];
    if (c === ')' || c === ']') depth++;
    else if (c === '(' || c === '[') { if (!depth) break; depth--; }
    else if (depth) continue;
    else if (c === '>' && view[j - 1] !== '-' && view[j + 1] !== '=') angle++;
    else if (c === '<') { if (angle) angle--; }
    else if (c === '}' && enclosing(view, j) >= 0 && AFTER_BLOCK.test(view.slice(j + 1, mark))) mark = j = enclosing(view, j);
    else if (c === '{' || c === '}' || c === ';') break;
    else if (isBreak(c) && !angle) {
      let p = j - 1;
      while (p >= 0 && /\s/.test(view[p])) p--;
      const before = view.slice(Math.max(0, p - 10), p + 1);
      const next = view.slice(j + 1, end).trimStart();
      if (!LINE_GOES_ON.test(before) && !headerParen(view, p) && !GOES_ON_LINE.test(next)
        && !(NAMED_NEXT.test(before) && /^[\p{L}_]/u.test(next) && !HARD_KEYWORD.test(next)) && !classHeaderNext(view, p, j)) break;
      j = p + 1;
    }
  }
  return flat(view, j + 1, end);
}

// The keywords a brace can be the body or block of. object, class and interface take it after a header
// of any length (an object expression always has a body); the others only right after them (a lambda
// delegate after by, a when entry's block after ->) or right after their (…). An anonymous function
// (funHead) takes it right after its (…) and its return type.
const DECLARES = new Set(['object', 'class', 'interface']);
const BEFORE_BRACE = new Set(['try', 'finally', 'init', 'do', 'else', 'when', 'by', '->']);
const BEFORE_PARENS = new Set(['if', 'when', 'catch', 'while', 'for']);

// The keyword whose body or block the bracket after a header (braceHeader) is, as { word, at, end, n }
// (offsets in the header, and the keyword's token number), or null for a lambda, a function's body or a
// call's arguments, which no keyword takes. The header is read from its end, or from token from back,
// and each block it holds takes a keyword of its own first, so an object expression or a when in a
// delegation keeps its own brace. A block may have labels and annotations before it (notify@{ … },
// @Suppress(…) { … }, read by pastMarks), and an anonymous function a receiver and a return type. A
// brace after an =, a ?:, && or ||, with its own annotations and label (by fun(): () -> String =
// label@{ … }), is a lambda as a value, which no keyword takes. A name after . or :: is a member's. A named function, a property or a type alias ends
// the search: the bracket belongs to that declaration, not to one before it.
function braceOwner(head, from = Infinity) {
  const tokens = [...head.matchAll(/[\p{L}_][\p{L}\p{Nd}_]*|\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}|->|::|\S/gu)];
  // The number of the first token at or after offset at of the header.
  const tokenAt = (at) => {
    let n = 0;
    while (n < tokens.length && tokens[n].index < at) n++;
    return n;
  };
  // Whether token n, past the labels and annotations from it, is a brace or the header's end.
  const brace = (n) => {
    if (n < tokens.length) n = tokenAt(pastMarks(head, tokens[n].index));
    return n >= tokens.length || tokens[n][0][0] === '{';
  };
  // Whether the brace at offset at of the header follows =, ?:, && or ||, past its annotations and label.
  const value = (at) => /(?:=|\?:|&&|\|\|)\s*$/.test(head.slice(0, marksStart(head, at)));
  if (from === Infinity && value(head.length)) return null;
  for (let n = Math.min(from, tokens.length - 1), waiting = 1; n >= 0; n--) {
    const t = tokens[n][0];
    if (t[0] === '{') {
      if (!value(tokens[n].index)) waiting++;
      continue;
    }
    if (n && (tokens[n - 1][0] === '.' || tokens[n - 1][0] === '::')) continue;
    if (t === 'val' || t === 'var' || t === 'typealias') return null;
    let takes;
    if (t === 'fun') {
      const fn = funHead(head, tokens[n].index + t.length);
      if (!fn || fn.name !== null) return null;
      takes = brace(tokenAt(returnTypeEnd(head, closing(head, fn.open) + 1)));
    } else {
      takes = DECLARES.has(t) || (BEFORE_BRACE.has(t) && brace(n + 1))
        || (BEFORE_PARENS.has(t) && n + 1 < tokens.length && tokens[n + 1][0][0] === '(' && brace(n + 2));
    }
    if (takes && !--waiting) return { word: t, at: tokens[n].index, end: tokens[n].index + t.length, n };
  }
  return null;
}

// Whether a header's text declares a member from offset k on: a named function, a property or a type
// alias. Nothing in a class's or object's header does (an anonymous function, as funHead reads one, is
// not a declaration).
function declares(text, k) {
  for (const m of text.slice(k).matchAll(DECLARING)) {
    if (m[1] !== 'fun') return true;
    const fn = funHead(text, k + m.index + m[0].length);
    if (!fn || fn.name !== null) return true;
  }
  return false;
}

// Whether the flat text of an enum class's body before a { ends with an entry's annotations, name and
// arguments, so the { opens that entry's body. The entry starts at the body's start or after a comma,
// tried from the last one back, since a comma may also stand in an annotation's type arguments.
function entryBefore(text) {
  const starts = [0];
  for (let i = text.indexOf(','); i >= 0; i = text.indexOf(',', i + 1)) starts.push(i + 1);
  return starts.reverse().some((s) => {
    let k = skipBlanks(text, s);
    while (text[k] === '@') {
      const end = annotationEnd(text, k);
      if (end < 0) return false;
      k = skipBlanks(text, end);
    }
    const end = nameEnd(text, k);
    if (end < 0) return false;
    k = skipBlanks(text, end);
    if (text[k] === '(') k = skipBlanks(text, closing(text, k) + 1);
    return k === text.length;
  });
}

// Whether the { at open in a view opens an enum entry's body: it stands in an enum class's body before
// the ; that ends the entries, right after an entry's annotations (annotationEnd: type arguments, a
// use-site target such as @field:, or grouped as @[…]), its name and its arguments.
function enumEntry(view, open) {
  const e = enclosing(view, open);
  if (e < 0 || view[e] !== '{' || !/(?:^|[^\p{L}\p{Nd}_])enum\s+class(?![\p{L}\p{Nd}_])/u.test(braceHeader(view, e))) return false;
  const before = flat(view, e + 1, open);
  return !before.includes(';') && entryBefore(before);
}

// Whether the { at open in a view opens a companion object's body: the object that takes it is marked
// companion.
function companionBody(view, open) {
  const head = braceHeader(view, open);
  const owner = braceOwner(head);
  return !!owner && owner.word === 'object'
    && /(?:^|[^\p{L}\p{Nd}_])companion\s+(?:[\p{L}_][\p{L}\p{Nd}_]*\s+)*$/u.test(head.slice(0, owner.at));
}

// Whether the { at open in a view opens a class, object or interface body (members), not a block of
// code: a class, an object or an interface takes it, or it is an enum entry's body.
function classBody(view, open) {
  const owner = braceOwner(braceHeader(view, open));
  return owner ? DECLARES.has(owner.word) : enumEntry(view, open);
}

// Whether the { at open in a view opens a class or interface body, whose members belong to an instance.
function instanceBody(view, open) {
  const owner = braceOwner(braceHeader(view, open));
  return !!owner && (owner.word === 'class' || owner.word === 'interface');
}

// Whether the bracket at open in a view (a { or a () holds no instance of a class around it: anything in
// a companion object's header or body (its delegation runs with no instance either), or the body or
// header of a named object (not an object expression) or of a class or interface not marked inner. A
// bracket that an object expression, a lambda or a block owns is read on outwards: in such a declaration's
// header (class Panel : Hints by object : Hints { … }) it holds no instance either.
function withoutOuter(view, open) {
  const head = braceHeader(view, open);
  const companion = COMPANION.exec(head);
  if (companion && !declares(head, companion.index + companion[0].length)) return true;
  for (let owner = braceOwner(head); owner; owner = braceOwner(head, owner.n - 1)) {
    if (owner.word === 'object' && /^\s+[\p{L}_]/u.test(head.slice(owner.end))) return true;
    if (owner.word === 'class' || owner.word === 'interface') {
      return !/(?:^|[^\p{L}\p{Nd}_])inner\s+(?:[\p{L}_][\p{L}\p{Nd}_]*\s+)*$/u.test(head.slice(0, owner.at));
    }
  }
  return false;
}

// The entries of the when whose { is at open in a view: each one's conditions (the trimmed texts
// between its top-level commas, a trailing comma's empty one left out) and its body as [first, last],
// read as an if's branch is.
function whenEntries(view, open) {
  const close = closing(view, open);
  const out = [];
  for (let k = open + 1; ;) {
    while (k < close && /[\s;]/.test(view[k])) k++;
    if (k >= close) return out;
    let arrow = k;
    for (let depth = 0; arrow < close && (depth || !view.startsWith('->', arrow)); arrow++) {
      if ('([{'.includes(view[arrow])) depth++;
      else if (')]}'.includes(view[arrow])) depth--;
    }
    if (arrow >= close) throw new Error('gen-search: cannot read the page routing');
    const body = branch(view, arrow + 2);
    out.push({ conditions: split(view.slice(k, arrow), ',').map((c) => c.trim()).filter(Boolean), body });
    k = body[1] + 1;
  }
}

function settings(already) {
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.kt') && f !== 'SearchIndex.kt').sort();
  // A file's leading #! line is not code.
  const sources = files.map((f) => fs.readFileSync(path.join(SRC, f), 'utf8').replace(/^\uFEFF?#![^\r\n]*/, (s) => ' '.repeat(s.length)));
  const code = blankOut(sources.join('\n'), false);
  const view = blankOut(code, true);
  const fns = functions(code, view);
  // Where each file starts in the joined code: a private function is seen only from its own file.
  const starts = sources.map((s, n) => sources.slice(0, n).reduce((sum, t) => sum + t.length + 1, 0));
  const fileOf = (at) => starts.filter((s) => s <= at).length - 1;
  // A function declared inside another one's braces (a local function, or a member of a local class or
  // object) renders where it is called, not where it stands. A call from inside the function around it
  // (its owner) passes on the caller's flags, under the call's own named arguments, and the caller's
  // current card.
  const all = Object.values(fns).flat();
  // The innermost function whose body holds offset at, or undefined.
  const ownerOf = (at) => {
    let best;
    for (const e of all) if (e.at <= at && at < e.at + e.view.length && (!best || e.at > best.at)) best = e;
    return best;
  };
  for (const d of all) d.owner = d.scope ? ownerOf(d.scope[0]) : undefined;
  const inner = new Map();
  const declared = (fn) => {
    const key = fn.at + ':' + fn.view.length;
    if (!inner.has(key)) inner.set(key, all.filter((d) => d.at > fn.at && d.at < fn.at + fn.view.length).map((d) => [d.at - fn.at, d.at - fn.at + d.view.length - 1]));
    return inner.get(key);
  };
  // The definitions a call to name at offset at with n arguments can reach: the ones it sees, narrowed
  // to those that take n arguments when any do. A private one is seen only from its own file, and one
  // declared inside braces (a member, a local function) only from inside them, unless the call names a
  // receiver (qualified: Obj.Foo()), whose type is not read. A local function in a block of code is
  // seen only after its fun keyword, as in Kotlin. Of those that take n arguments, an unqualified call
  // takes the ones declared closest around it, as Kotlin's local and member declarations hide outer ones.
  // A companion's member ranks just after the class's own members, or first for a call inside the
  // companion. A class's own members are not seen from a nested class or object of it (one not marked
  // inner, a companion too), which holds no instance of it, nor from its header (the arguments and
  // delegation of a nested class or of the companion).
  const outerless = (d, at) => {
    if (!d.scope || d.block || d.companion || !instanceBody(view, d.scope[0])) return false;
    for (let b = enclosing(view, at); b > d.scope[0]; b = enclosing(view, b)) {
      if ((view[b] === '{' || view[b] === '(') && withoutOuter(view, b) && classBody(view, enclosing(view, b))) return true;
    }
    return false;
  };
  const targets = (name, at, n, qualified = false) => {
    const seen = (fns[name] || []).filter((d) => (!d.hidden || fileOf(d.at) === fileOf(at))
      && (!d.scope || qualified || (d.scope[0] < at && at < d.scope[1] && (!d.block || at > d.header) && !outerless(d, at))));
    const fit = seen.filter((d) => d.min <= n && n <= d.max);
    if (!fit.length) return seen;
    if (qualified) return fit;
    const depth = (d) => {
      if (!d.scope) return -1;
      if (!d.companion) return d.scope[0];
      return d.companion[0] < at && at < d.companion[1] ? d.companion[0] : d.scope[0] - 0.5;
    };
    const near = Math.max(...fit.map(depth));
    return fit.filter((d) => depth(d) === near);
  };
  // How many arguments the call whose ( is at open passes, a trailing lambda included: Kotlin takes one
  // on the call's line or a later one, with its annotations and label (content@{ … }, @Composable { … }).
  const count = (shape, open) => {
    const k = pastMarks(shape, skipBlanks(shape, closing(shape, open) + 1));
    return args(shape, open).length + (shape[k] === '{' ? 1 : 0);
  };
  // The cards and rows fn renders outside the skip ranges, and the definitions its calls reach, each
  // with the call's offset, its named true/false arguments, and whether the call stands inside the
  // definition's owner (closure: it also takes the caller's flags and card).
  const rows = (fn, skip = []) => callsIn(fn.view, new RegExp(NAME_START + '(MacCard|SwitchRow|MacRow)\\s*([({])', 'gu'), skip, declared(fn));
  function* callees(fn, skip = []) {
    for (const c of callsIn(fn.view, new RegExp(NAME_START + '([A-Z][A-Za-z0-9]*)\\s*\\(', 'gu'), skip, declared(fn))) {
      const open = c.index + c[0].length - 1;
      const at = fn.at + c.index;
      for (const d of targets(c[1], at, count(fn.view, open), receiverBefore(fn.view, c.index))) {
        const closure = d.owner !== undefined && d.owner.at <= at && at < d.owner.at + d.owner.view.length;
        yield { name: c[1], index: c.index, fn: d, flags: flags(fn.view, open), closure };
      }
    }
  }
  // Page's routing: the whens with Tab.X -> XPage(...) entries whose innermost function is the one
  // (Page) that holds the when with the most, in file order, a when inside another left to that one's
  // walk; a when in a function declared inside Page is that function's, not routing. Each entry's body
  // (a { block } or an expression) is walked for the pages its Tab.X conditions name. A body that is
  // Unit or empty shows no settings. Any other body must render a row or call a composable defined
  // here, and any other condition (else too, unless its body is Unit or empty) stops generation, so a
  // page is never dropped silently.
  const tally = new Map();
  for (const m of view.matchAll(new RegExp(NAME_START + 'Tab\\s*\\.\\s*[A-Za-z]+\\s*->\\s*\\{?\\s*[A-Z][A-Za-z0-9]*\\s*\\(', 'gu'))) {
    const open = enclosing(view, m.index);
    if (view[open] === '{' && opensWhen(view, open)) tally.set(open, (tally.get(open) || 0) + 1);
  }
  const best = [...tally].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  const routing = best ? best[0] : -1;
  const holder = ownerOf(routing);
  if (!holder) throw new Error('gen-search: no when (tab) { Tab.X -> XPage(...) } found in a function');
  // A when in Page's local content that does not run is not routing, read as the walk reads it.
  const unused = deadContent(holder.view, []).map(([a, b]) => [holder.at + a, holder.at + b]);
  const whens = [];
  for (const open of [...tally.keys()].sort((a, b) => a - b)) {
    const outer = whens[whens.length - 1];
    if (ownerOf(open) === holder && !unused.some(([a, b]) => open >= a && open <= b)
      && !(outer !== undefined && open < closing(view, outer))) whens.push(open);
  }
  const pages = [];
  for (const { conditions, body: [a, b] } of whens.flatMap((open) => whenEntries(view, open))) {
    const body = { code: code.slice(a, b + 1), view: view.slice(a, b + 1), at: a };
    const none = /^\{?[\s;]*(?:Unit)?[\s;]*\}?$/.test(body.view.trim());
    const tabs = conditions.map((c) => (/^Tab\s*\.\s*([A-Za-z]+)$/.exec(c) || [])[1]);
    const unread = conditions.find((c, n) => !tabs[n] && !(c === 'else' && none));
    if (unread !== undefined) throw new Error(`gen-search: cannot read the page condition ${unread}`);
    if (none) continue;
    if (rows(body).next().done && callees(body).next().done) throw new Error(`gen-search: cannot follow the page for Tab.${tabs.join(', Tab.')}`);
    for (const page of tabs) pages.push({ page, body });
  }
  // ALSO_ON's rows stand on Page calling PeerPage, and on a definition that call reaches rendering them,
  // itself or in the functions declared inside it that its calls reach.
  const shows = (root, call, label) => {
    const looked = new Set();
    const look = (fn) => {
      if (looked.has(fn)) return false;
      looked.add(fn);
      return renders(fn, call, label, declared(fn))
        || [...callees(fn)].some((c) => c.fn.at > root.at && c.fn.at < root.at + root.view.length && look(c.fn));
    };
    return look(root);
  };
  for (const [label, , owner, call] of ALSO_ON) {
    const reached = [...callees(holder)].filter((c) => c.name === owner).map((c) => c.fn);
    if (!reached.length) throw new Error(`gen-search: the pages' composable does not call ${owner}`);
    if (!reached.some((fn) => shows(fn, call, label))) throw new Error(`gen-search: ${label} is not a ${call} in ${owner}`);
  }
  const seen = new Set(already);
  const out = [];
  const add = (t, page, card) => {
    if (t.includes('{') || t.length > 80 || seen.has(t)) return;
    seen.add(t);
    out.push({ t, page, card });
  };
  for (const { page, body } of pages) {
    const visited = new Set();
    const queue = [[body, {}, '']];
    while (queue.length) {
      const [fn, given, from] = queue.shift();
      const key = fn.at + JSON.stringify(Object.entries(given).sort()) + '|' + from;
      if (visited.has(key)) continue;
      visited.add(key);
      const skip = skipped(fn.view, given);
      // The current card, set by each MacCard in order, starting from the card the walk came in with.
      let card = from;
      const changes = [];
      for (const m of rows(fn, skip)) {
        if (m[2] === '{') { if (m[1] === 'MacCard') { card = ''; changes.push([m.index, card]); } continue; }
        const open = m.index + m[0].length - 1;
        const reach = targets(m[1], fn.at + m.index, count(fn.view, open), receiverBefore(fn.view, m.index));
        const t = title(fn, open + 1, reach.map((d) => d.first));
        if (m[1] === 'MacCard') { card = t === null ? '' : t; changes.push([m.index, card]); if (t !== null) add(t, page, ''); }
        else if (t !== null) add(t, page, card);
      }
      const cardAt = (i) => changes.reduce((now, [k, value]) => (k < i ? value : now), from);
      for (const c of callees(fn, skip)) queue.push(c.closure ? [c.fn, { ...given, ...c.flags }, cardAt(c.index)] : [c.fn, c.flags, '']);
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
