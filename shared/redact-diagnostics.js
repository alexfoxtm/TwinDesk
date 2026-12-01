// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One forward pass over a Refresh now diagnostic. A complete record is copied when it has no
// sensitive field, or re-emitted with those fields masked. A malformed, truncated, or too-deep
// record is withheld through the next line that is independently plain text. The pass does not
// decode an unresolved span and does not try to preserve that span's original escape spelling.
'use strict';

const SENSITIVE = /password|passwd|token|secret|authorization|credential|api[_-]?key|cookie/i;
const MAX_DEPTH = 32;
const MASK = '[redacted]';
const KEY_MARK = '[private key]';

function scanContainer(text, start) {
  const open = text[start];
  if (open !== '{' && open !== '[') return -1;
  let depth = 0;
  let quote = false;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { i += 1; continue; }
      if (c === '"') quote = false;
      continue;
    }
    if (c === '"') { quote = true; continue; }
    if (c === '{' || c === '[') {
      depth += 1;
      if (depth > MAX_DEPTH) return -1;
    } else if (c === '}' || c === ']') {
      depth -= 1;
      if (depth === 0) return i + 1;
      if (depth < 0) return -1;
    }
  }
  return -1;
}

function consumeQuoted(text, start) {
  if (text[start] !== '"') return -1;
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === '\\') { i += 1; continue; }
    if (text[i] === '"') return i + 1;
  }
  return -1;
}

function looksSensitive(value, depth) {
  const stack = [{ value, depth }];
  while (stack.length) {
    const item = stack.pop();
    if (!item.value || typeof item.value !== 'object') continue;
    if (item.depth > MAX_DEPTH) return true;
    const entries = Array.isArray(item.value) ? item.value.map((child) => ['', child]) : Object.entries(item.value);
    for (const [key, child] of entries) {
      if (key && SENSITIVE.test(key)) return true;
      if (typeof child === 'string' && (SENSITIVE.test(child) || /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(child) || /\bbearer\s+\S/i.test(child))) return true;
      if (child && typeof child === 'object') stack.push({ value: child, depth: item.depth + 1 });
    }
  }
  return false;
}

function embedContainers(text, depth) {
  let result = '';
  for (let i = 0; i < text.length;) {
    if (text[i] === '{') {
      const end = scanContainer(text, i);
      if (end > 0) {
        const cleaned = emitParsed(text.slice(i, end), depth + 1);
        if (cleaned !== '') result += cleaned;
        i = end;
        continue;
      }
      return result;
    }
    result += text[i];
    i += 1;
  }
  return result;
}

function scrubPlain(text, depth = 0) {
  let out = String(text).replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, KEY_MARK);
  if (depth <= 3) out = embedContainers(out, depth);
  out = out.replace(/\b(?:authorization|cookie|set-cookie)\b\s*[:=][^\n\r]*/gi, (match) => `${match.slice(0, match.search(/[:=]/)).trim()}: ${MASK}`);
  out = out.replace(/\bbearer\s+\S+/gi, 'Bearer ' + MASK);
  out = out.replace(/\b(?:password|passwd|token|secret|authorization|credential|api[_-]?key|cookie)\b\s*[:=][^\n\r]*/gi, (match) => `${match.slice(0, match.search(/[:=]/)).trim()}=${MASK}`);
  return out;
}

// A complete JSON object or array stored in a string is one record. A truncated one is withheld.
function storedRecord(text, depth) {
  const inner = String(text).trim();
  if (!inner.startsWith('{') && !inner.startsWith('[')) return null;
  const end = scanContainer(inner, 0);
  if (end !== inner.length) return '';
  if (depth > 3) return '';
  return emitParsed(inner, depth + 1);
}

function readJsonString(text, start) {
  const end = consumeQuoted(text, start);
  if (end < 0) return null;
  try { return { end, value: JSON.parse(text.slice(start, end)), raw: text.slice(start, end) }; }
  catch { return null; }
}

function skipJsonValue(text, start) {
  if (start >= text.length) return -1;
  const c = text[start];
  if (c === '"') return consumeQuoted(text, start);
  if (c === '{' || c === '[') return scanContainer(text, start);
  let i = start;
  while (i < text.length && !/[\s,\]}]/.test(text[i])) i += 1;
  return i > start ? i : -1;
}

// Copy a complete record, keeping every non-sensitive token as it was written. Only a sensitive
// key or a sensitive string is replaced, so a neighboring integer or pretty-printed field stays.
function maskContainer(text, start, end, depth) {
  if (depth > 3) return JSON.stringify(MASK);
  const open = text[start];
  let i = start + 1;
  let out = open;
  while (i < end - 1) {
    const space = i;
    while (i < end - 1 && /\s/.test(text[i])) i += 1;
    out += text.slice(space, i);
    if (i >= end - 1) break;
    if (text[i] === ',') { out += ','; i += 1; continue; }
    if (open === '{') {
      const key = readJsonString(text, i);
      if (!key) return '';
      out += key.raw;
      i = key.end;
      const colon = i;
      while (i < end && /\s/.test(text[i])) i += 1;
      if (text[i] !== ':') return '';
      i += 1;
      while (i < end && /\s/.test(text[i])) i += 1;
      out += text.slice(colon, i);
      if (SENSITIVE.test(key.value)) {
        const skipped = skipJsonValue(text, i);
        if (skipped < 0) return '';
        out += JSON.stringify(MASK);
        i = skipped;
      } else {
        const value = maskJsonValue(text, i, depth);
        if (!value) return '';
        out += value.raw;
        i = value.end;
      }
      continue;
    }
    const value = maskJsonValue(text, i, depth);
    if (!value) return '';
    out += value.raw;
    i = value.end;
  }
  return out + text.slice(i, end);
}

function maskJsonValue(text, start, depth) {
  const c = text[start];
  if (c === '{' || c === '[') {
    const end = scanContainer(text, start);
    if (end < 0) return null;
    return { end, raw: maskContainer(text, start, end, depth + 1) };
  }
  if (c === '"') {
    const read = readJsonString(text, start);
    if (!read) return null;
    if (SENSITIVE.test(read.value) || /\bbearer\s+\S/i.test(read.value) || /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(read.value)) {
      return { end: read.end, raw: JSON.stringify(scrubPlain(read.value, depth)) };
    }
    const stored = storedRecord(read.value, depth);
    if (stored !== null) return { end: read.end, raw: JSON.stringify(stored) };
    return { end: read.end, raw: read.raw };
  }
  const end = skipJsonValue(text, start);
  if (end < 0) return null;
  return { end, raw: text.slice(start, end) };
}

function emitParsed(span, depth = 0) {
  if (depth > 3) return '';
  let value;
  try { value = JSON.parse(span); } catch { return ''; }
  const sensitive = looksSensitive(value, 1);
  if (!sensitive && !(typeof value === 'string' && (SENSITIVE.test(value) || value.includes('{')))) return span;
  if (typeof value === 'string') {
    const inner = value.trim();
    if (inner.startsWith('{') || inner.startsWith('[')) {
      const end = scanContainer(inner, 0);
      if (end !== inner.length) return '';
      const cleaned = emitParsed(inner, depth + 1);
      return cleaned === '' ? '' : JSON.stringify(cleaned);
    }
    return JSON.stringify(scrubPlain(value, depth));
  }
  if (span[0] === '{' || span[0] === '[') return maskContainer(span, 0, span.length, depth);
  return '';
}

function nextPlainLine(text, from) {
  let i = from;
  while (i < text.length) {
    const nl = text.indexOf('\n', i);
    const end = nl < 0 ? text.length : nl + 1;
    const line = text.slice(i, nl < 0 ? text.length : nl);
    const plain = line.trim() && !/^[[\]{}",:]+$/.test(line.trim()) && !/^[{\["']/.test(line.trim())
      && !/"\s*:/.test(line) && !/^\s*[}\]]/.test(line)
      && !/^(?:password|passwd|token|secret|authorization|credential|api[_-]?key|cookie)\b/i.test(line.trim());
    if (plain && /[A-Za-z]/.test(line) && !line.includes(MASK)) return i;
    i = end;
    if (nl < 0) break;
  }
  return text.length;
}

function redactDiagnostics(text) {
  const src = String(text ?? '');
  let out = '';
  let i = 0;
  let holdQuote = '';
  while (i < src.length) {
    if (holdQuote) {
      const end = src.indexOf(holdQuote, i);
      i = end < 0 ? src.length : end + 1;
      holdQuote = '';
      continue;
    }
    if (src.startsWith('-----BEGIN ', i) && /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(src.slice(i, i + 80))) {
      const mark = src.slice(i).match(/^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/);
      out += KEY_MARK;
      i += mark ? mark[0].length : src.length - i;
      continue;
    }
    if (src[i] === '{' || src[i] === '[') {
      const end = scanContainer(src, i);
      if (end < 0) { i = nextPlainLine(src, i + 1); continue; }
      out += emitParsed(src.slice(i, end));
      i = end;
      continue;
    }
    if (src[i] === '"') {
      const end = consumeQuoted(src, i);
      if (end < 0) { i = nextPlainLine(src, i + 1); continue; }
      const span = src.slice(i, end);
      const tail = src[end] || '';
      if (tail === '' || tail === '\n' || tail === '\r' || tail === ' ' || tail === '\t') out += emitParsed(span);
      else out += scrubPlain(span);
      i = end;
      continue;
    }
    const nl = src.indexOf('\n', i);
    const lineEnd = nl < 0 ? src.length : nl + 1;
    const line = src.slice(i, lineEnd);
    if (/\\/.test(line) && /\b(?:bearer|authorization|password|passwd|token|secret|api[_-]?key|cookie)\b/i.test(line)) {
      i = lineEnd;
      continue;
    }
    const openSingle = line.match(/\b(?:password|passwd|token|secret|authorization|credential|api[_-]?key|cookie)\b\s*[:=]\s*'/i);
    if (openSingle && !line.slice(openSingle.index + openSingle[0].length).includes("'")) {
      holdQuote = "'";
      i = lineEnd;
      continue;
    }
    out += scrubPlain(line);
    i = lineEnd;
  }
  return out;
}

module.exports = { redactDiagnostics };
