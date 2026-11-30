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
  for (let i = start; i < text.length; i++) {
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
const SECRET_KEY = /"(?:\\.|[^"\\])*(?:password|passwd|token|secret|authorization|credential)(?:\\.|[^"\\])*"\s*:/i;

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

function containsSensitive(text) {
  return SECRET_KEY.test(text);
}

function whitespace(text, start) {
  const match = /^\s*/.exec(text.slice(start));
  return match ? match[0] : '';
}

// A JSON string that itself holds a diagnostic. The original bytes stay when the decoded text
// has nothing to mask; otherwise only the redacted decoding is written back.
function redactString(text, start, depth) {
  const end = endOfJsonString(text, start);
  if (end < 0) return null;
  const raw = text.slice(start, end);
  let decoded;
  try { decoded = JSON.parse(raw); } catch { return null; }
  if (typeof decoded !== 'string') return null;
  const trimmed = decoded.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[' && trimmed[0] !== '"')) {
    return { end, out: raw, changed: false };
  }
  if (depth >= MAX_DEPTH) {
    return containsSensitive(decoded) || containsSensitive(raw)
      ? { end, out: '[redacted]', changed: true }
      : { end, out: raw, changed: false };
  }
  const inner = redactDocument(decoded, depth + 1);
  if (inner === decoded) return { end, out: raw, changed: false };
  return { end, out: JSON.stringify(inner), changed: true };
}

function redactContainer(text, start, depth, open, close) {
  const end = consumeJson(text, start);
  if (end < 0) return null;
  const slice = text.slice(start, end);
  if (depth >= MAX_DEPTH) {
    return containsSensitive(slice)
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
    const c = text[i];
    if (c !== '{' && c !== '[' && c !== '"') { out += c; continue; }
    const parsed = c === '"' ? redactString(text, i, depth) : redactJsonValue(text, i, depth);
    if (!parsed) { out += c; continue; }
    out += parsed.out;
    i = parsed.end - 1;
  }
  return out;
}

function redactDocument(text, depth) {
  if (!mentionsSecret(text)) return text;
  return redactTextual(redactEmbedded(text, depth));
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
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[private key]');
  const decoded = standaloneString(stripped);
  if (decoded !== null) {
    const redacted = redactDocument(decoded, 0);
    if (redacted !== decoded) return redacted;
    return stripped;
  }
  return redactDocument(stripped, 0);
}

module.exports = { redactDiagnostics };
