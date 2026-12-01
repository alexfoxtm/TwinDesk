// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run by macOS osascript. Only the three-state result leaves this process.
ObjC.import('Foundation');

function plist(data, format) {
  return $.NSPropertyListSerialization.propertyListWithDataOptionsFormatError(data, 0, format, null);
}

// Each format supplies the original dictionary entries, array items and string values.
// A match needs a unique path. Absence requires every possible path to be complete.
function membership(team, root, { entries, items, string }) {
  const fields = entries(root);
  if (!fields) return 'unknown';
  const mappings = fields.filter(([key]) => key === 'IDEProvisioningTeamByIdentifier');
  if (!mappings.length) return 'absent';
  if (mappings.length !== 1) return 'unknown';
  const accounts = entries(mappings[0][1]);
  if (!accounts) return 'unknown';

  const seen = new Set(), repeated = new Set();
  for (const [key] of accounts) {
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  let complete = true;
  for (const [key, list] of accounts) {
    const records = typeof key === 'string' && !repeated.has(key) && items(list);
    if (!records) { complete = false; continue; }
    for (const record of records) {
      const ids = entries(record)?.filter(([name]) => name === 'teamID');
      const id = ids?.length === 1 ? string(ids[0][1]) : null;
      if (id === team) return 'present';
      if (typeof id !== 'string' || !/^[A-Z0-9]{10}$/.test(id)) complete = false;
    }
  }
  return complete ? 'absent' : 'unknown';
}

function decode(data, encoding) {
  const text = $.NSString.alloc.initWithDataEncoding(data, encoding);
  if (text.isNil() || !text.dataUsingEncoding(encoding).isEqualToData(data)) return null;
  return text.js;
}

// Use the original key spelling and the native plist types. Prefixes keep equal keys distinct
// during dictionary decoding, including when the format reuses a key as a string value.
function taggedMembership(team, root, prefix) {
  function untag(name) {
    if (!name.startsWith(prefix)) throw Error();
    return name.slice(name.indexOf('.', prefix.length) + 1);
  }
  return membership(team, root, {
    entries(node) {
      if (!node.isKindOfClass($.NSDictionary)) return null;
      return node.allKeys.js.map((key) => [untag(key.js), node.objectForKey(key)]);
    },
    items: (node) => node.isKindOfClass($.NSArray) ? node.js : null,
    string(node) {
      if (!node.isKindOfClass($.NSString)) return null;
      return node.js.startsWith(prefix) ? untag(node.js) : node.js;
    },
  });
}

function utf8Declaration(source) {
  return source.replace(/^<\?xml\s+[^?]*\?>/, (decl) => decl.replace(/(\sencoding\s*=\s*)(["'])[^"']*\2/, '$1"UTF-8"'));
}

function xmlMembership(team, data, unicodeText, prefix) {
  // Plist decoding alone can stop after the root. Require a new final processing instruction
  // beyond the original bytes, including any incomplete code unit or trailing content.
  const end = prefix + 'end';
  const utf8 = $.NSUTF8StringEncoding;
  let source = unicodeText === null ? null : utf8Declaration(unicodeText);
  const input = source === null ? data.mutableCopy : $(source).dataUsingEncoding(utf8).mutableCopy;
  input.appendData($('<?' + end + '?>').dataUsingEncoding(utf8));
  const doc = $.NSXMLDocument.alloc.initWithDataOptionsError(input, $.NSXMLNodeLoadExternalEntitiesNever, null);
  if (doc.isNil() || !Number(doc.childCount)) return 'unknown';
  const last = doc.childAtIndex(Number(doc.childCount) - 1);
  if (last.kind !== $.NSXMLProcessingInstructionKind || last.name.js !== end) return 'unknown';
  if (source === null) {
    const charset = doc.characterEncoding;
    const encoding = charset.isNil() ? utf8 : $.CFStringConvertEncodingToNSStringEncoding($.CFStringConvertIANACharSetNameToEncoding(charset));
    const text = $.NSString.alloc.initWithDataEncoding(data, encoding);
    if (text.isNil()) return 'unknown';
    source = utf8Declaration(text.js);
  }

  // Tag actual key elements in the validated source. A DOM serialization would normalize
  // literal line endings even in account keys. Skip comments, CDATA, PIs and quoted attributes.
  // A DOCTYPE's internal subset contains its own declarations, comments and PIs.
  const markup = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^["'>]|"[^"]*"|'[^']*')*[\[>]|<(?:[^>"']|"[^"]*"|'[^']*')*>/g;
  let index = 0;
  const tagged = source.replace(markup, (tag) => {
    if (!/^<key[\s/>]/.test(tag)) return tag;
    const label = prefix + index++ + '.';
    return tag.endsWith('/>') ? tag.slice(0, -2) + '>' + label + '</key>' : tag + label;
  });
  return taggedMembership(team, plist($(tagged).dataUsingEncoding(utf8), null), prefix);
}

// Foundation has already validated the binary plist. Follow only the object references needed
// for membership. Dictionary key and value references occupy two parallel lists on disk.
function binaryMembership(team, data) {
  const bytes = data.bytes, size = Number(data.length), trailer = size - 32;
  function uint(at, width) {
    if (!Number.isSafeInteger(at) || at < 0 || width < 1 || width > 8 || at + width > size) throw Error();
    let value = 0;
    for (let i = 0; i < width; i++) value = value * 256 + bytes[at + i];
    if (!Number.isSafeInteger(value)) throw Error();
    return value;
  }
  const offsetSize = uint(trailer + 6, 1), refSize = uint(trailer + 7, 1);
  const count = uint(trailer + 8, 8), top = uint(trailer + 16, 8), table = uint(trailer + 24, 8);
  function object(ref) {
    if (ref >= count) throw Error();
    const at = uint(table + ref * offsetSize, offsetSize);
    if (at < 8 || at >= table) throw Error();
    const marker = uint(at, 1), type = marker >> 4;
    let length = marker & 15, start = at + 1;
    if (length === 15 && [0x5, 0x6, 0x7, 0xa, 0xd].includes(type)) {
      const integer = uint(start++, 1);
      if (integer >> 4 !== 1) throw Error();
      const width = 2 ** (integer & 15);
      length = uint(start, width);
      start += width;
    }
    return { type, length, start };
  }
  const encodings = { 0x5: $.NSASCIIStringEncoding, 0x6: $.NSUTF16BigEndianStringEncoding, 0x7: $.NSUTF8StringEncoding };
  function string(ref) {
    const { type, length, start } = object(ref);
    if (!(type in encodings)) return null;
    const byteLength = length * (type === 0x6 ? 2 : 1);
    if (start + byteLength > table) throw Error();
    return decode(data.subdataWithRange($.NSMakeRange(start, byteLength)), encodings[type]);
  }
  function refs(ref, dict) {
    const { type, length, start } = object(ref);
    if (type !== (dict ? 0xd : 0xa)) return null;
    if (start + length * refSize * (dict ? 2 : 1) > table) throw Error();
    const child = (i) => uint(start + i * refSize, refSize);
    return Array.from({ length }, (_, i) => dict ? [string(child(i)), child(length + i)] : child(i));
  }
  return membership(team, top, { entries: (ref) => refs(ref, true), items: (ref) => refs(ref, false), string });
}

// Give each textual dictionary key a unique prefix before native decoding. Quoting, escapes,
// comments and OpenStep data stay in their original syntax, so the parser supplies the key text.
function textMembership(team, source, openStep, prefix) {
  const tokens = openStep ? /\/\*[\s\S]*?\*\/|\/\/[^\r\n\u2028\u2029]*|<[^>]*>|["']|[a-zA-Z0-9_$/:.+-]+|[^\s]/g : /"/g;
  const colon = /\s*:/y;
  const parts = [];
  let from = 0, index = 0, expectKey = false, match;
  while ((match = tokens.exec(source))) {
    const token = match[0];
    if (token.startsWith('/*') || token.startsWith('//')) continue;
    const quoted = token === '"' || token === "'";
    if (quoted) {
      // Find the closing quote without a regular-expression stack proportional to the value.
      let end = tokens.lastIndex;
      for (;;) {
        end = source.indexOf(token, end);
        if (end < 0) throw Error();
        let slash = end;
        while (slash > match.index && source[slash - 1] === '\\') slash--;
        const escaped = (end - slash) % 2 !== 0;
        end++;
        if (!escaped) break;
      }
      tokens.lastIndex = end;
    }
    colon.lastIndex = tokens.lastIndex;
    if (openStep ? expectKey && token !== '}' : colon.test(source)) {
      const start = match.index + (quoted ? 1 : 0);
      parts.push(source.slice(from, start), prefix + index++ + '.');
      from = start;
    }
    expectKey = token === '{' || token === ';';
  }
  parts.push(source.slice(from));
  const tagged = parts.join('');
  const root = openStep ? plist($(tagged).dataUsingEncoding($.NSUTF8StringEncoding), null) : $(JSON.parse(tagged));
  return taggedMembership(team, root, prefix);
}

function read(team, data) {
  const format = Ref();
  const root = plist(data, format);
  const isDictionary = !root.isNil() && root.isKindOfClass($.NSDictionary);
  if (format[0] === $.NSPropertyListBinaryFormat_v1_0) return isDictionary ? binaryMembership(team, data) : 'unknown';

  // UTF-32LE and UTF-16LE share the first two BOM bytes. Check the longest marks first.
  const unicode = [$.NSUTF32LittleEndianStringEncoding, $.NSUTF32BigEndianStringEncoding,
    $.NSUTF16LittleEndianStringEncoding, $.NSUTF16BigEndianStringEncoding, $.NSUTF8StringEncoding];
  const range = $.NSMakeRange(0, data.length);
  let text = null;
  for (const encoding of unicode) {
    const mark = $('\uFEFF').dataUsingEncoding(encoding);
    if (Number(data.rangeOfDataOptionsRange(mark, $.NSDataSearchAnchored, range).location) !== 0) continue;
    const body = data.subdataWithRange($.NSMakeRange(mark.length, Number(data.length) - Number(mark.length)));
    text = decode(body, encoding);
    if (text === null) return 'unknown';
    break;
  }

  const prefix = 'td' + $.NSUUID.UUID.UUIDString.js + '.';
  if (format[0] === $.NSPropertyListXMLFormat_v1_0) return isDictionary ? xmlMembership(team, data, text, prefix) : 'unknown';
  const encodings = unicode.reverse();
  if (isDictionary && text === null) {
    const detected = $.NSString.stringEncodingForDataEncodingOptionsConvertedStringUsedLossyConversion(data, $({}), null, null);
    if (Number(detected) && !encodings.includes(detected)) encodings.unshift(detected);
  }
  for (const encoding of text === null ? encodings : [null]) {
    const source = text === null ? decode(data, encoding) : text;
    if (source === null) continue;
    if (isDictionary) {
      // Rule out implicit .strings dictionaries and partial trailing comments.
      const wrapped = plist($('(\n' + source + '\n)').dataUsingEncoding($.NSUTF8StringEncoding), null);
      if (!wrapped.isNil() && wrapped.isKindOfClass($.NSArray) && Number(wrapped.count) === 1 &&
        root.isEqual(wrapped.objectAtIndex(0))) return textMembership(team, source, true, prefix);
    } else {
      try { return textMembership(team, source, false, prefix); } catch { /* Try the next encoding. */ }
    }
  }
  return 'unknown';
}

function run([team]) {
  try { return read(team, $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile); }
  catch { return 'unknown'; }
}
