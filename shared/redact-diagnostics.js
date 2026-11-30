// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One forward pass for Refresh now diagnostics. A password, token, secret, credential,
// authorization, API key, or cookie value is removed whole. Text that the pass classifies as
// harmless keeps its original bytes. A span that hits a depth, closure, or decode limit is
// replaced and never copied through.
'use strict';

const SENSITIVE_NAME = /password|passwd|token|secret|authorization|credential|api[_-]?key|cookie/i;
const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const MAX_DEPTH = 8;
const MASK = '[redacted]';
const KEY_MARK = '[private key]';

function mightHide(text) {
  return SENSITIVE_NAME.test(text) || /\\u[0-9a-fA-F]{4}/.test(text) || PRIVATE_KEY.test(text)
    || /\bbearer\s+\S/i.test(text);
}

function isIdent(c) {
  return /[A-Za-z0-9_.-]/.test(c);
}

function skipSpace(text, i) {
  const start = i;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i += 1;
  return { i, raw: text.slice(start, i) };
}

function consumeQuoted(text, start, quote) {
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === '\\') { i += 2; continue; }
    if (text[i] === quote) return i + 1;
    if (quote !== '"' && text[i] === '\n') return i;
    i += 1;
  }
  return -1;
}

function consumeJson(text, start) {
  const open = text[start];
  if (open !== '{' && open !== '[') return -1;
  let depth = 0;
  let quote = '';
  for (let i = start; i < text.length; i += 1) {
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

function skipLiteral(text, i) {
  const match = /^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i));
  return match ? i + match[0].length : -1;
}

function skipValue(text, i) {
  const c = text[i];
  if (c === '"') return consumeQuoted(text, i, '"');
  if (c === '{' || c === '[') return consumeJson(text, i);
  return skipLiteral(text, i);
}

function decodeKey(raw) {
  try {
    const name = JSON.parse(raw);
    return typeof name === 'string' ? name : '';
  } catch {
    return null;
  }
}

function headerEnd(text, i) {
  let j = i;
  while (j < text.length && text[j] !== '\n' && text[j] !== '\r') j += 1;
  return j;
}

// Authorization, Cookie, and Bearer are matched only at a token boundary, then consumed
// through their own delimiter: the rest of the header, or one bearer token.
function matchScheme(text, i) {
  if (i > 0 && /[A-Za-z0-9_]/.test(text[i - 1])) return 0;
  const rest = text.slice(i);
  const header = /^(?:authorization|cookie|set-cookie)\b(\s*[:=]\s*)/i.exec(rest);
  if (header) return header[0].length + (headerEnd(text, i + header[0].length) - (i + header[0].length));
  const bearer = /^bearer\s+/i.exec(rest);
  if (!bearer) return 0;
  const token = /^[A-Za-z0-9._~+/-]+=*/.exec(rest.slice(bearer[0].length));
  if (!token || token[0].length < 8) return 0;
  return bearer[0].length + token[0].length;
}

function matchAssignment(text, i) {
  if (i > 0 && isIdent(text[i - 1])) return 0;
  let j = i;
  if (text[j] === '"' || text[j] === "'") return 0;
  while (j < text.length && isIdent(text[j])) j += 1;
  if (j === i || !SENSITIVE_NAME.test(text.slice(i, j))) return 0;
  const sep = /^\s*[:=]\s*/.exec(text.slice(j));
  if (!sep) return 0;
  const valueAt = j + sep[0].length;
  const c = text[valueAt];
  if (c === '"' || c === "'") {
    const end = consumeQuoted(text, valueAt, c);
    return end < 0 ? -1 : end - i;
  }
  if (c === '{' || c === '[') {
    const end = consumeJson(text, valueAt);
    return end < 0 ? -1 : end - i;
  }
  return headerEnd(text, valueAt) - i;
}

function advanceRaw(raw, i) {
  if (i >= raw.length) return -1;
  if (raw[i] !== '\\') return i + 1;
  if (raw[i + 1] === 'u' && /^[0-9a-fA-F]{4}/.test(raw.slice(i + 2, i + 6))) return i + 6;
  return raw[i + 1] == null ? -1 : i + 2;
}

// Copy a JSON string literal, replacing decoded spans in one raw-cursor walk.
function applySpans(raw, decoded, spans) {
  let rawI = 1;
  let decI = 0;
  let out = '"';
  let spanAt = 0;
  const bodyEnd = raw.endsWith('"') ? raw.length - 1 : raw.length;
  while (decI < decoded.length) {
    const span = spanAt < spans.length ? spans[spanAt] : null;
    if (span && span.start === decI) {
      out += MASK;
      while (decI < span.end) {
        rawI = advanceRaw(raw, rawI);
        if (rawI < 0) return '';
        decI += 1;
      }
      spanAt += 1;
      continue;
    }
    const stop = span ? span.start : decoded.length;
    while (decI < stop) {
      const next = advanceRaw(raw, rawI);
      if (next < 0) return '';
      out += raw.slice(rawI, next);
      rawI = next;
      decI += 1;
    }
  }
  if (rawI !== bodyEnd || spanAt !== spans.length) return '';
  return out + (raw.endsWith('"') ? '"' : '');
}

function walk(text, depth, spans) {
  if (depth > MAX_DEPTH) return mightHide(text) ? null : text;
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '{' || c === '[') {
      const end = consumeJson(text, i);
      if (end < 0) return mightHide(text.slice(i)) ? null : out + text.slice(i);
      if (!mightHide(text.slice(i, end))) {
        out += text.slice(i, end);
        i = end;
        continue;
      }
      const inner = redactContainer(text, i, end, depth, spans);
      if (inner == null) return null;
      out += inner;
      i = end;
      continue;
    }
    if (c === '"') {
      const end = consumeQuoted(text, i, '"');
      if (end < 0) return mightHide(text.slice(i)) ? null : out + text.slice(i);
      const raw = text.slice(i, end);
      if (!mightHide(raw)) {
        out += raw;
        i = end;
        continue;
      }
      const replaced = redactString(raw, depth, spans, i);
      if (replaced == null) return null;
      out += replaced;
      i = end;
      continue;
    }
    const scheme = matchScheme(text, i);
    if (scheme < 0) return null;
    if (scheme > 0) {
      const valueAt = /^(?:authorization|cookie|set-cookie)\b(\s*[:=]\s*)|^bearer\s+/i.exec(text.slice(i));
      const prefix = valueAt ? valueAt[0].length : 0;
      if (spans) spans.push({ start: i + prefix, end: i + scheme });
      else out += text.slice(i, i + prefix) + MASK;
      i += scheme;
      continue;
    }
    if (isIdent(c)) {
      const assigned = matchAssignment(text, i);
      if (assigned < 0) return null;
      if (assigned > 0) {
        const head = text.slice(i, i + assigned);
        const keyEnd = i + head.search(/\s*[:=]/);
        const afterKey = /^\s*[:=]\s*/.exec(text.slice(keyEnd));
        const at = keyEnd + afterKey[0].length;
        if (spans) spans.push({ start: at, end: i + assigned });
        else out += text.slice(i, at) + MASK;
        i += assigned;
        continue;
      }
      let j = i + 1;
      while (j < text.length && isIdent(text[j])) j += 1;
      out += text.slice(i, j);
      i = j;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function redactContainer(text, start, end, depth, spans) {
  if (depth > MAX_DEPTH) return mightHide(text.slice(start, end)) ? null : text.slice(start, end);
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let out = open;
  let p = start + 1;
  let first = true;
  while (p < end - 1) {
    const lead = skipSpace(text, p);
    if (text[lead.i] === close) return out + text.slice(p, end);
    out += lead.raw;
    p = lead.i;
    if (!first) {
      if (text[p] !== ',') return null;
      out += ',';
      p += 1;
      const gap = skipSpace(text, p);
      out += gap.raw;
      p = gap.i;
    }
    first = false;
    if (open === '{') {
      if (text[p] !== '"') return null;
      const keyEnd = consumeQuoted(text, p, '"');
      if (keyEnd < 0) return null;
      const keyRaw = text.slice(p, keyEnd);
      const keyName = decodeKey(keyRaw);
      if (keyName == null) return null;
      out += keyRaw;
      p = keyEnd;
      const before = skipSpace(text, p);
      if (text[before.i] !== ':') return null;
      const after = skipSpace(text, before.i + 1);
      out += before.raw + ':' + after.raw;
      p = after.i;
      if (SENSITIVE_NAME.test(keyName)) {
        const valueEnd = skipValue(text, p);
        if (valueEnd < 0) return null;
        if (spans) spans.push({ start: p, end: valueEnd });
        else out += MASK;
        p = valueEnd;
      } else if (!redactKept(text, p, depth + 1, spans, (value, next) => { out += value; p = next; })) {
        return null;
      }
    } else if (!redactKept(text, p, depth + 1, spans, (value, next) => { out += value; p = next; })) {
      return null;
    }
  }
  return p <= end ? out + text.slice(p, end) : null;
}

function redactKept(text, p, depth, spans, write) {
  const c = text[p];
  if (c === '"' || c === '{' || c === '[') {
    const end = c === '"' ? consumeQuoted(text, p, '"') : consumeJson(text, p);
    if (end < 0) return false;
    const slice = text.slice(p, end);
    if (!mightHide(slice)) { write(slice, end); return true; }
    if (c === '"') {
      const replaced = redactString(slice, depth, spans, p);
      if (replaced == null) return false;
      write(replaced, end);
      return true;
    }
    const inner = redactContainer(text, p, end, depth, spans);
    if (inner == null) return false;
    write(inner, end);
    return true;
  }
  const lit = skipLiteral(text, p);
  if (lit < 0) return false;
  write(text.slice(p, lit), lit);
  return true;
}

function redactString(raw, depth, spans, base) {
  let decoded;
  try { decoded = JSON.parse(raw); } catch { return null; }
  if (typeof decoded !== 'string') return raw;
  if (!mightHide(decoded) && !mightHide(raw)) return raw;
  const maskLiteral = () => {
    if (spans) spans.push({ start: base, end: base + raw.length });
    return `"${MASK}"`;
  };
  // A nested literal past the depth budget cannot be classified, so the whole literal goes.
  if (depth >= MAX_DEPTH) return mightHide(decoded) || mightHide(raw) ? maskLiteral() : raw;
  const innerSpans = [];
  const redacted = walk(decoded, depth + 1, innerSpans);
  if (redacted == null) return null;
  if (innerSpans.length === 0) return redacted === decoded ? raw : maskLiteral();
  // Spans from the decoded walk are in decoded coordinates. Apply them to this literal.
  const applied = applySpans(raw, decoded, innerSpans);
  if (!applied) return null;
  if (spans && applied !== raw) spans.push({ start: base, end: base + raw.length });
  return applied;
}

function redactDiagnostics(text) {
  const input = String(text ?? '')
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, KEY_MARK);
  if (!mightHide(input) && !input.includes(KEY_MARK)) return input;
  const out = walk(input, 0, null);
  if (out == null) return MASK;
  return out;
}

module.exports = { redactDiagnostics };
