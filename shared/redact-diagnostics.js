// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One sanitizer for Refresh now. The page line and the detailed log both see its result, in the
// signing service and in provisioning. A password, token, secret, credential, or authorization
// value is removed whole: quoted text (including an escaped quote), a JSON object or array, a
// value nested inside a serialized JSON string, and the rest of an authorization header.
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

function redactTextual(text) {
  const s = String(text ?? '')
    .replace(/\b(authorization)(\s*[:=]\s*)[^\n]*/gi, '$1$2[redacted]');
  let out = '';
  let last = 0;
  for (const match of s.matchAll(KEY_PATTERN)) {
    const valueAt = match.index + match[0].length;
    if (valueAt < last) continue;
    out += s.slice(last, valueAt);
    out += '[redacted]';
    last = consumeSecretValue(s, valueAt);
  }
  return out + s.slice(last);
}

function nestedContainer(value, depth) {
  if (typeof value !== 'string' || depth > 6) return undefined;
  const trimmed = value.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[' && trimmed[0] !== '"')) return undefined;
  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === 'string') return nestedContainer(parsed, depth + 1);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch { /* a normal sentence, not a serialized diagnostic */ }
  return undefined;
}

function redactValue(value, depth) {
  if (depth > 8) return value;
  if (typeof value === 'string') {
    const inner = nestedContainer(value, 0);
    if (inner !== undefined) return JSON.stringify(redactValue(inner, depth + 1));
    return redactTextual(value);
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : redactValue(child, depth + 1);
    }
    return out;
  }
  return value;
}

function redactEmbeddedJson(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{' && text[i] !== '[') { out += text[i]; continue; }
    const end = consumeJson(text, i);
    if (end <= i) { out += text[i]; continue; }
    const slice = text.slice(i, end);
    try {
      out += JSON.stringify(redactValue(JSON.parse(slice), 0));
      i = end - 1;
    } catch {
      out += text[i];
    }
  }
  return out;
}

function redactDiagnostics(text) {
  const stripped = String(text ?? '')
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[private key]');
  return redactTextual(redactEmbeddedJson(stripped));
}

module.exports = { redactDiagnostics };
