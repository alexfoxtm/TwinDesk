// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One forward pass for Refresh now diagnostics. Known password, token, secret, credential,
// authorization, API-key, cookie, bearer, and private-key forms are masked where they are
// classified. A malformed, ambiguous, truncated, or unsupported credential-bearing record is
// withheld through the next boundary this pass can prove. A newline inside an unresolved value
// does not start a new record. Adjacent records that this pass can classify are kept. Harmless
// text is copied unchanged. The pass does not decode a span and write its raw bytes back.
'use strict';

const SENSITIVE_NAME = /password|passwd|token|secret|authorization|credential|api[_-]?key|cookie/i;
const MAX_DEPTH = 8;
const MASK = '[redacted]';
const KEY_MARK = '[private key]';
const QUOTED_MASK = '"[redacted]"';

function mightHide(text) {
  return SENSITIVE_NAME.test(text) || /\\u[0-9a-fA-F]{4}/.test(text) || /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text)
    || /\bbearer\s+\S/i.test(text)
    || /\b(?:authorization|cookie|set-cookie|bearer)\b[^\n]{0,8}\\/i.test(text);
}

function maskKeys(text) {
  return String(text).replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, KEY_MARK);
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

// Authorization, Cookie, and Bearer are matched only at a token boundary and consumed through
// their own delimiter. A bearer token of any length is the credential, not a prose word that
// merely follows the letters.
function matchScheme(text, i) {
  if (i > 0 && /[A-Za-z0-9_]/.test(text[i - 1])) return 0;
  const rest = text.slice(i);
  const header = /^(?:authorization|cookie|set-cookie)\b(\s*[:=]\s*)/i.exec(rest);
  if (header) return header[0].length + (headerEnd(text, i + header[0].length) - (i + header[0].length));
  const bearer = /^bearer\s+/i.exec(rest);
  if (!bearer) return 0;
  const token = /^\S+/.exec(rest.slice(bearer[0].length));
  if (!token || !token[0]) return 0;
  return bearer[0].length + token[0].length;
}

// A quoted or bare sensitive label is consumed only together with its separator and value.
// A label with no value is left for the caller.
function matchAssignment(text, i) {
  if (i > 0 && isIdent(text[i - 1])) return 0;
  let labelEnd = i;
  let label = '';
  if (text[i] === '"' || text[i] === "'") {
    const end = consumeQuoted(text, i, text[i]);
    if (end < 0) return 0;
    if (text[i] === '"') {
      const decoded = decodeKey(text.slice(i, end));
      if (decoded == null) return mightHide(text.slice(i, end)) ? -1 : 0;
      label = decoded;
    } else label = text.slice(i + 1, end - 1);
    if (!SENSITIVE_NAME.test(label)) return 0;
    labelEnd = end;
  } else {
    let j = i;
    while (j < text.length && isIdent(text[j])) j += 1;
    if (j === i || !SENSITIVE_NAME.test(text.slice(i, j))) return 0;
    labelEnd = j;
  }
  const sep = /^\s*[:=]\s*/.exec(text.slice(labelEnd));
  if (!sep) return 0;
  const valueAt = labelEnd + sep[0].length;
  if (valueAt >= text.length) return -1;
  const c = text[valueAt];
  let valueEnd;
  if (c === '"' || c === "'") valueEnd = consumeQuoted(text, valueAt, c);
  else if (c === '{' || c === '[') valueEnd = consumeJson(text, valueAt);
  else valueEnd = headerEnd(text, valueAt);
  return valueEnd < 0 ? -1 : valueEnd - i;
}

// One decoded character, in raw JSON spelling. A failed walk is not a license to reserialize.
function rawOffset(raw, decodedIndex) {
  if (raw[0] !== '"') return -1;
  let r = 1;
  let d = 0;
  while (d < decodedIndex) {
    if (r >= raw.length - 1) return -1;
    if (raw[r] === '\\') {
      if (raw[r + 1] === 'u' && /^[0-9a-fA-F]{4}/.test(raw.slice(r + 2, r + 6))) r += 6;
      else if (raw[r + 1] == null) return -1;
      else r += 2;
    } else r += 1;
    d += 1;
  }
  return r;
}

// Copy raw JSON spelling for each unchanged span. A mask is inserted only when the following
// literal occurs once, so an ambiguous gap is withheld instead of guessed.
function spliceMasks(raw, decoded, redacted) {
  if (!(raw.startsWith('"') && raw.endsWith('"'))) return null;
  if (decoded === redacted) return raw;
  const masks = ['[private key]', '[redacted]'];
  let rPos = 0;
  let dPos = 0;
  let rawOut = '"';
  let proved = false;
  const copyDecoded = (from, to) => {
    const start = rawOffset(raw, from);
    const end = rawOffset(raw, to);
    if (start < 0 || end < start || end > raw.length - 1) return false;
    rawOut += raw.slice(start, end);
    return true;
  };
  while (rPos <= redacted.length) {
    let maskAt = -1;
    let mask = '';
    for (const candidate of masks) {
      const at = redacted.indexOf(candidate, rPos);
      if (at >= 0 && (maskAt < 0 || at < maskAt || (at === maskAt && candidate.length > mask.length))) {
        maskAt = at;
        mask = candidate;
      }
    }
    const literal = redacted.slice(rPos, maskAt < 0 ? redacted.length : maskAt);
    if (literal) {
      const at = decoded.indexOf(literal, dPos);
      if (at < 0 || decoded.indexOf(literal, at + literal.length) >= 0) break;
      if (!copyDecoded(at, at + literal.length)) return null;
      dPos = at + literal.length;
      proved = true;
    }
    if (maskAt < 0) return proved || dPos === decoded.length ? `${rawOut}"` : null;
    rawOut += mask;
    proved = true;
    rPos = maskAt + mask.length;
  }
  return proved ? `${rawOut}[redacted]"` : null;
}

function redactString(raw, depth) {
  let decoded;
  try { decoded = JSON.parse(raw); }
  catch { return mightHide(raw) || /\\/.test(raw) ? QUOTED_MASK : raw; }
  if (typeof decoded !== 'string') return mightHide(raw) || /\\/.test(raw) ? QUOTED_MASK : raw;
  const decodedMasked = maskKeys(decoded);
  const hidden = mightHide(decodedMasked) || mightHide(raw) || decodedMasked !== decoded;
  if (!hidden) return raw;
  if (depth >= MAX_DEPTH) return QUOTED_MASK;
  const inner = redactText(decodedMasked, depth + 1);
  if (inner === decoded) return raw;
  const spliced = spliceMasks(raw, decoded, inner);
  return spliced != null ? spliced : QUOTED_MASK;
}

// A container that does not close is unresolved. One walk records the last complete value and
// the next proven boundary. It does not search the same suffix again.
function scanValue(text, i) {
  const lead = skipSpace(text, i);
  i = lead.i;
  if (i >= text.length) return { kind: 'truncated' };
  const c = text[i];
  if (c === '{' || c === '[') return scanContainer(text, i);
  if (c === '"') {
    const end = consumeQuoted(text, i, '"');
    return end < 0 ? { kind: 'truncated' } : { kind: 'closed', end };
  }
  const lit = skipLiteral(text, i);
  return lit < 0 ? { kind: 'boundary', at: i } : { kind: 'closed', end: lit };
}

function scanContainer(text, start) {
  const close = text[start] === '[' ? ']' : '}';
  const object = close === '}';
  let i = start + 1;
  let first = true;
  let safeEnd = start + 1;
  while (true) {
    i = skipSpace(text, i).i;
    if (i >= text.length) return { kind: 'truncated', safeEnd };
    if (text[i] === close) return { kind: 'closed', end: i + 1 };
    if (!first) {
      if (text[i] !== ',') return { kind: 'boundary', at: i, safeEnd };
      i = skipSpace(text, i + 1).i;
      if (i >= text.length) return { kind: 'truncated', safeEnd };
    }
    first = false;
    if (object) {
      if (text[i] !== '"') return { kind: 'boundary', at: i, safeEnd };
      const keyEnd = consumeQuoted(text, i, '"');
      if (keyEnd < 0) return { kind: 'truncated', safeEnd };
      i = skipSpace(text, keyEnd).i;
      if (i >= text.length) return { kind: 'truncated', safeEnd };
      if (text[i] !== ':') return { kind: 'boundary', at: i, safeEnd };
      i += 1;
    }
    const value = scanValue(text, i);
    if (value.kind === 'truncated') return { kind: 'truncated', safeEnd };
    if (value.kind === 'boundary') return { kind: 'boundary', at: value.at, safeEnd };
    i = value.end;
    safeEnd = i;
  }
}

function closedPrefix(text, start, cut) {
  let end = cut;
  while (end > start && ' \t\r\n'.includes(text[end - 1])) end -= 1;
  if (end > start && text[end - 1] === ',') end -= 1;
  while (end > start && ' \t\r\n'.includes(text[end - 1])) end -= 1;
  if (end <= start + 1) return '';
  return text.slice(start, end) + (text[start] === '[' ? ']' : '}');
}

function redactKept(text, p, depth, write) {
  const c = text[p];
  if (c === '"' || c === '{' || c === '[') {
    const end = c === '"' ? consumeQuoted(text, p, '"') : consumeJson(text, p);
    if (end < 0) return false;
    const slice = text.slice(p, end);
    if (c === '"') write(redactString(slice, depth), end);
    else if (!mightHide(slice)) write(slice, end);
    else write(redactContainer(text, p, end, depth), end);
    return true;
  }
  const lit = skipLiteral(text, p);
  if (lit < 0) return false;
  write(text.slice(p, lit), lit);
  return true;
}

function redactContainer(text, start, end, depth) {
  const slice = text.slice(start, end);
  if (depth > MAX_DEPTH) return mightHide(slice) ? QUOTED_MASK : slice;
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let out = open;
  let p = start + 1;
  let first = true;
  const withhold = () => out + QUOTED_MASK + close;
  while (p < end - 1) {
    const lead = skipSpace(text, p);
    if (text[lead.i] === close) return out + text.slice(p, end);
    out += lead.raw;
    p = lead.i;
    if (!first) {
      if (text[p] !== ',') return withhold();
      out += ',';
      p += 1;
      const gap = skipSpace(text, p);
      out += gap.raw;
      p = gap.i;
    }
    first = false;
    if (open === '{') {
      if (text[p] !== '"') return withhold();
      const keyEnd = consumeQuoted(text, p, '"');
      if (keyEnd < 0) return withhold();
      const keyRaw = text.slice(p, keyEnd);
      const keyName = decodeKey(keyRaw);
      if (keyName == null) return withhold();
      out += keyRaw;
      p = keyEnd;
      const before = skipSpace(text, p);
      if (text[before.i] !== ':') return withhold();
      const after = skipSpace(text, before.i + 1);
      out += before.raw + ':' + after.raw;
      p = after.i;
      if (SENSITIVE_NAME.test(keyName)) {
        const valueEnd = skipValue(text, p);
        if (valueEnd < 0 || valueEnd > end) return withhold();
        out += QUOTED_MASK;
        p = valueEnd;
      } else if (!redactKept(text, p, depth + 1, (value, next) => { out += value; p = next; })) {
        return withhold();
      }
    } else if (!redactKept(text, p, depth + 1, (value, next) => { out += value; p = next; })) {
      return withhold();
    }
  }
  return p <= end ? out + text.slice(p, end) : withhold();
}

// A scheme whose whitespace is still an escape is unclassified. Withhold that line and keep going.
function ambiguousScheme(text, i) {
  if (i > 0 && /[A-Za-z0-9_]/.test(text[i - 1])) return 0;
  const name = /^(?:authorization|cookie|set-cookie|bearer)\b/i.exec(text.slice(i));
  if (!name) return 0;
  if (!/^[ \t]*\\/.test(text.slice(i + name[0].length))) return 0;
  return headerEnd(text, i) - i;
}

function redactText(text, depth) {
  if (depth > MAX_DEPTH) return mightHide(text) ? QUOTED_MASK : text;
  let out = '';
  let i = 0;
  while (i < text.length) {
    const scheme = matchScheme(text, i);
    if (scheme < 0) return out + QUOTED_MASK;
    if (scheme > 0) {
      const head = /^(?:authorization|cookie|set-cookie)\b\s*[:=]\s*|^bearer\s+/i.exec(text.slice(i));
      const prefix = head ? head[0].length : 0;
      out += text.slice(i, i + prefix) + MASK;
      i += scheme;
      continue;
    }
    const ambiguous = ambiguousScheme(text, i);
    if (ambiguous > 0) {
      out += MASK;
      i += ambiguous;
      continue;
    }
    const assigned = matchAssignment(text, i);
    if (assigned < 0) return out + MASK;
    if (assigned > 0) {
      const head = text.slice(i, i + assigned);
      const split = head.search(/\s*[:=]/);
      const keyEnd = i + (split < 0 ? 0 : split);
      const sep = /^\s*[:=]\s*/.exec(text.slice(keyEnd));
      const at = keyEnd + (sep ? sep[0].length : 0);
      out += text.slice(i, at) + MASK;
      i += assigned;
      continue;
    }
    const c = text[i];
    if (c === '{' || c === '[') {
      const walked = scanContainer(text, i);
      if (walked.kind === 'closed') {
        const slice = text.slice(i, walked.end);
        if (!mightHide(slice)) out += slice;
        else out += redactContainer(text, i, walked.end, depth);
        i = walked.end;
        continue;
      }
      const prefix = closedPrefix(text, i, walked.safeEnd);
      if (prefix) out += redactText(prefix, depth);
      if (walked.kind === 'truncated') return out;
      i = walked.at;
      continue;
    }
    if (c === '"') {
      const end = consumeQuoted(text, i, '"');
      if (end < 0) return out + QUOTED_MASK;
      out += redactString(text.slice(i, end), depth);
      i = end;
      continue;
    }
    if (isIdent(c)) {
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

function redactDiagnostics(text) {
  const input = String(text ?? '');
  const masked = maskKeys(input);
  if (masked === input && !mightHide(masked)) return input;
  return redactText(masked, 0);
}

module.exports = { redactDiagnostics };
