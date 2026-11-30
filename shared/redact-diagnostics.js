// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One sanitizer for Refresh now. The page line and the detailed log both see its result, in the
// signing service and in provisioning. A password, token, secret, credential, or authorization
// value is removed whole: quoted text (including an escaped quote), a JSON object or array, a
// value nested inside a serialized JSON string, and the rest of an authorization header.
// Sensitive spans are replaced in the original text. A diagnostic with nothing sensitive is
// returned unchanged, including its spacing and integers JSON.parse cannot keep.
'use strict';

const SENSITIVE_KEY = /password|passwd|token|secret|authorization|credential/i;
const KEY_PATTERN = /((?:["']?)[A-Za-z0-9_.-]*(?:password|passwd|token|secret|authorization|credential)[A-Za-z0-9_.-]*(?:["']?))(\s*[:=]\s*)/gi;
const UNICODE_ESCAPE = /\\u[0-9a-fA-F]{4}/;
// A diagnostic at the exec buffer is not walked bracket by bracket. The textual pass still runs.
const STRUCTURED_LIMIT = 1024 * 1024;
const SCAN_BUDGET = 1024 * 1024;
const SCAN_WINDOW = 64 * 1024;
let scanLeft = SCAN_BUDGET;

function consumeQuoted(text, start, quote) {
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === '\\') { i += 2; continue; }
    if (text[i] === quote) return i + 1;
    if (text[i] === '\n') return i;
    i += 1;
  }
  return text.length;
}

// A JSON object or array, with strings skipped so a brace inside a value does not end it.
function consumeJson(text, start) {
  const open = text[start];
  if (open !== '{' && open !== '[') return -1;
  let depth = 0;
  let quote = '';
  const stop = Math.min(text.length, start + SCAN_WINDOW);
  for (let i = start; i < stop; i++) {
    if (scanLeft <= 0) return -1;
    scanLeft -= 1;
    const c = text[i];
    if (quote) {
      if (c === '\\') { i += 1; continue; }
      if (c === quote) quote = '';
      continue;
    }
    if (c === '"') { quote = c; continue; }
    if (c === '{' || c === '[') depth += 1;
    else if (c === '}' || c === ']') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function consumeSecretValue(text, start) {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  if (text[i] === '"' || text[i] === "'") return consumeQuoted(text, i, text[i]);
  if (text[i] === '{' || text[i] === '[') {
    const end = consumeJson(text, i);
    if (end > i) return end;
  }
  const bare = /\S+/.exec(text.slice(i));
  return i + (bare ? bare[0].length : 0);
}

function mentionsSecret(text) {
  return /password|passwd|token|secret|authorization|credential/i.test(text);
}

function redactTextual(text) {
  const s = String(text ?? '')
    .replace(/\b(authorization)(\s*[:=]\s*)[^\n]*/gi, '$1$2[redacted]');
  let out = '';
  let last = 0;
  KEY_PATTERN.lastIndex = 0;
  for (const match of s.matchAll(KEY_PATTERN)) {
    const valueAt = match.index + match[0].length;
    if (valueAt < last) continue;
    out += s.slice(last, valueAt);
    out += '[redacted]';
    last = consumeSecretValue(s, valueAt);
  }
  return out + s.slice(last);
}

const MAX_DEPTH = 8;

function endOfJsonString(text, start) {
  if (text[start] !== '"') return -1;
  const end = consumeQuoted(text, start, '"');
  return text[end - 1] === '"' ? end : -1;
}

function copyLiteral(text, start) {
  const match = /^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(text.slice(start));
  return match ? { end: start + match[0].length, out: match[0], changed: false } : null;
}

function skipValue(text, start) {
  const c = text[start];
  if (c === '"') {
    const end = endOfJsonString(text, start);
    return end < 0 ? null : { end };
  }
  if (c === '{' || c === '[') {
    const end = consumeJson(text, start);
    return end < 0 ? null : { end };
  }
  const literal = copyLiteral(text, start);
  return literal ? { end: literal.end } : null;
}

// A raw key, or a key whose letters are written with \\u escapes. The value stays out of this test.
function sensitiveSubtree(slice) {
  const keyPattern = /"((?:\\.|[^"\\])*)"\s*:/g;
  for (const match of String(slice).matchAll(keyPattern)) {
    try {
      const name = JSON.parse(`"${match[1]}"`);
      if (typeof name === 'string' && SENSITIVE_KEY.test(name)) return true;
    } catch { /* a broken key is not classified as a credential */ }
  }
  return false;
}

// Map a decoded string index back into the original JSON string literal, escapes included.
function rawOffset(raw, decodedIndex) {
  let i = 1;
  let d = 0;
  while (i < raw.length && d < decodedIndex) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      i += raw[i + 1] === 'u' ? 6 : 2;
      d += 1;
    } else {
      i += 1;
      d += 1;
    }
  }
  return i;
}

// Replace masked spans inside the original literal so an unrelated \\/ stays \\/.
function spliceJsonString(raw, decoded, redacted) {
  if (decoded === redacted) return raw;
  const tokens = ['[redacted]', '[private key]'];
  const parts = [];
  let i = 0;
  while (i < redacted.length) {
    let next = -1;
    let token = '';
    for (const candidate of tokens) {
      const at = redacted.indexOf(candidate, i);
      if (at !== -1 && (next === -1 || at < next)) { next = at; token = candidate; }
    }
    if (next === -1) {
      parts.push(redacted.slice(i));
      break;
    }
    if (next > i) parts.push(redacted.slice(i, next));
    parts.push({ token });
    i = next + token.length;
  }
  let decodedAt = 0;
  let out = raw[0] || '"';
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    if (typeof part === 'string') {
      if (!decoded.startsWith(part, decodedAt)) return JSON.stringify(redacted);
      out += raw.slice(rawOffset(raw, decodedAt), rawOffset(raw, decodedAt + part.length));
      decodedAt += part.length;
      continue;
    }
    const next = parts[p + 1];
    let end = decoded.length;
    if (typeof next === 'string') {
      if (next === '') end = decodedAt;
      else {
        const at = decoded.indexOf(next, decodedAt);
        if (at < 0) return JSON.stringify(redacted);
        end = at;
      }
    }
    out += part.token;
    decodedAt = end;
  }
  if (decodedAt !== decoded.length) return JSON.stringify(redacted);
  return out + (raw.at(-1) === '"' ? '"' : '');
}

function whitespace(text, start) {
  const match = /^\s*/.exec(text.slice(start));
  return match ? match[0] : '';
}

// A JSON string that itself holds a diagnostic, including one that follows other words.
// Unchanged text keeps the original escapes. A masked span is written into that literal.
function redactString(text, start, depth) {
  const end = endOfJsonString(text, start);
  if (end < 0) return null;
  const raw = text.slice(start, end);
  let decoded;
  try { decoded = JSON.parse(raw); } catch { return null; }
  if (typeof decoded !== 'string') return null;
  if (depth >= MAX_DEPTH) {
    return sensitiveSubtree(decoded) || sensitiveSubtree(raw)
      ? { end, out: '[redacted]', changed: true }
      : { end, out: raw, changed: false };
  }
  const inner = redactDocument(decoded, depth + 1);
  if (inner === decoded) return { end, out: raw, changed: false };
  const next = spliceJsonString(raw, decoded, inner);
  return { end, out: next, changed: next !== raw };
}

function redactContainer(text, start, depth, open, close) {
  const end = consumeJson(text, start);
  if (end < 0) return null;
  const slice = text.slice(start, end);
  if (depth >= MAX_DEPTH) {
    return sensitiveSubtree(slice)
      ? { end, out: '[redacted]', changed: true }
      : { end, out: slice, changed: false };
  }
  let out = open;
  let p = start + 1;
  let first = true;
  while (p < end - 1) {
    const before = p;
    const leading = whitespace(text, p);
    if (text[p + leading.length] === close) {
      out += text.slice(p, end);
      return { end, out: out === slice ? slice : out, changed: out !== slice };
    }
    out += leading;
    p += leading.length;
    if (!first) {
      if (text[p] !== ',') return null;
      out += ',';
      p += 1;
      const gap = whitespace(text, p);
      out += gap;
      p += gap.length;
    }
    first = false;
    if (open === '{') {
      const keyEnd = endOfJsonString(text, p);
      if (keyEnd < 0) return null;
      const keyRaw = text.slice(p, keyEnd);
      let keyName = '';
      try { keyName = JSON.parse(keyRaw); } catch { return null; }
      out += keyRaw;
      p = keyEnd;
      const beforeColon = whitespace(text, p);
      const colon = p + beforeColon.length;
      if (text[colon] !== ':') return null;
      const afterColon = whitespace(text, colon + 1);
      out += beforeColon + ':' + afterColon;
      p = colon + 1 + afterColon.length;
      if (typeof keyName === 'string' && SENSITIVE_KEY.test(keyName)) {
        const skipped = skipValue(text, p);
        if (!skipped) return null;
        out += '[redacted]';
        p = skipped.end;
      } else {
        const value = redactJsonValue(text, p, depth + 1);
        if (!value) return null;
        out += value.out;
        p = value.end;
      }
    } else {
      const value = redactJsonValue(text, p, depth + 1);
      if (!value) return null;
      out += value.out;
      p = value.end;
    }
    if (p <= before) return null;
  }
  out += text.slice(p, end);
  return { end, out: out === slice ? slice : out, changed: out !== slice };
}

function redactJsonValue(text, start, depth) {
  const c = text[start];
  if (c === '{') return redactContainer(text, start, depth, '{', '}');
  if (c === '[') return redactContainer(text, start, depth, '[', ']');
  if (c === '"') return redactString(text, start, depth);
  return copyLiteral(text, start);
}

function redactEmbedded(text, depth) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (scanLeft <= 0) return out + text.slice(i);
    const c = text[i];
    if (c !== '{' && c !== '[' && c !== '"') { out += c; continue; }
    const parsed = c === '"' ? redactString(text, i, depth) : redactJsonValue(text, i, depth);
    if (!parsed) { out += c; continue; }
    out += parsed.out;
    i = parsed.end - 1;
  }
  return out;
}

function mustInspect(text) {
  return mentionsSecret(text) || UNICODE_ESCAPE.test(text);
}

function redactDocument(text, depth) {
  if (!mustInspect(text)) return text;
  return redactTextual(scanLeft > 0 ? redactEmbedded(text, depth) : text);
}

// A standalone JSON string is a record, not a sentence. Decode it before a page line or a log
// body is chosen, and only when redaction changes the decoded text. Anything else keeps the
// bytes it arrived with.
function standaloneString(text) {
  const start = text.search(/\S/);
  if (start < 0 || text[start] !== '"') return null;
  const end = endOfJsonString(text, start);
  if (end < 0 || text.slice(end).trim() !== '') return null;
  try {
    const decoded = JSON.parse(text.slice(start, end));
    return typeof decoded === 'string' ? decoded : null;
  } catch {
    return null;
  }
}

function redactDiagnostics(text) {
  const stripped = String(text ?? '')
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '[private key]');
  const previous = scanLeft;
  scanLeft = stripped.length > STRUCTURED_LIMIT ? 0 : SCAN_BUDGET;
  try {
    const decoded = standaloneString(stripped);
    if (decoded !== null) {
      const redacted = redactDocument(decoded, 0);
      if (redacted !== decoded) return redacted;
      return stripped;
    }
    return redactDocument(stripped, 0);
  } finally {
    scanLeft = previous;
  }
}

module.exports = { redactDiagnostics };
