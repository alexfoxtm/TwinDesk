// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run by macOS osascript. Only the three-state result leaves this process.
ObjC.import('Foundation');

function plist(data, format) {
  return $.NSPropertyListSerialization.propertyListWithDataOptionsFormatError(data, 0, format, null);
}

// NSString can discard a partial final Unicode code unit. Accept a decoding only when it
// accounts for every original byte, including any byte-order mark.
function decode(data, encoding) {
  const text = $.NSString.alloc.initWithDataEncoding(data, encoding);
  if (text.isNil() || !text.dataUsingEncoding(encoding).isEqualToData(data)) return null;
  return text.js;
}

// Verify that the document parser reaches the end of this snapshot. A decoder can otherwise
// discard an incomplete final character at EOF. Only a boolean XPath answer is captured.
function completeXML(data, unicodeText) {
  const end = 'td-' + $.NSUUID.UUID.UUIDString.js;
  const input = unicodeText === null ? data.mutableCopy : $(unicodeText).dataUsingEncoding($.NSUTF8StringEncoding).mutableCopy;
  input.appendData($('<?' + end + '?>').dataUsingEncoding($.NSUTF8StringEncoding));
  const task = $.NSTask.alloc.init;
  task.launchPath = '/usr/bin/xmllint';
  // The BOM-marked text is already decoded. Ignore its old encoding declaration on the UTF-8 validation copy.
  task.arguments = ['--nonet', ...(unicodeText === null ? [] : ['--noenc']), '--xpath',
    "boolean(/processing-instruction('" + end + "'))", '-'];
  const stdin = $.NSPipe.pipe, stdout = $.NSPipe.pipe;
  task.standardInput = stdin;
  task.standardOutput = stdout;
  task.standardError = $.NSFileHandle.fileHandleWithNullDevice;
  task.launch;
  try { stdin.fileHandleForWriting.writeData(input); } finally { stdin.fileHandleForWriting.closeFile; }
  task.waitUntilExit;
  const answer = stdout.fileHandleForReading.readDataToEndOfFile;
  return Number(task.terminationStatus) === 0 && $.NSString.alloc.initWithDataEncoding(answer, $.NSUTF8StringEncoding).js.trim() === 'true';
}

function dictionary(data) {
  const format = Ref();
  const root = plist(data, format);
  const isDictionary = !root.isNil() && root.isKindOfClass($.NSDictionary);
  if (format[0] === $.NSPropertyListBinaryFormat_v1_0) return isDictionary ? root : null;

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
    if (text === null) return null;
    break;
  }

  if (format[0] === $.NSPropertyListXMLFormat_v1_0) {
    return isDictionary && completeXML(data, text) ? root : null;
  }

  const encodings = unicode.reverse();
  if (isDictionary && text === null) {
    const detected = $.NSString.stringEncodingForDataEncodingOptionsConvertedStringUsedLossyConversion(data, $({}), null, null);
    if (Number(detected) && !encodings.includes(detected)) encodings.unshift(detected);
  }
  for (const encoding of text === null ? encodings : [null]) {
    const source = text === null ? decode(data, encoding) : text;
    if (source === null) continue;
    if (isDictionary) {
      // OpenStep also reads implicit .strings files (even empty input) as dictionaries. Require
      // the same dictionary as a single array element, with a complete trailing comment.
      const wrapped = plist($('(\n' + source + '\n)').dataUsingEncoding($.NSUTF8StringEncoding), null);
      if (!wrapped.isNil() && wrapped.isKindOfClass($.NSArray) && Number(wrapped.count) === 1 &&
        root.isEqual(wrapped.objectAtIndex(0))) return root;
    } else {
      // JSON is also supported. Its parser must consume the complete string.
      try {
        const json = JSON.parse(source);
        if (json && typeof json === 'object' && !Array.isArray(json)) return $(json);
      } catch { /* Try the next Unicode encoding when there was no mark. */ }
    }
  }
  return null;
}

function run([team]) {
  const root = dictionary($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile);
  if (!root) return 'unknown';
  const mapping = root.objectForKey('IDEProvisioningTeamByIdentifier');
  if (mapping.isNil()) return 'absent';
  if (!mapping.isKindOfClass($.NSDictionary)) return 'unknown';
  let complete = true;
  for (const teams of mapping.allValues.js) {
    if (!teams.isKindOfClass($.NSArray)) { complete = false; continue; }
    for (const record of teams.js) {
      if (!record.isKindOfClass($.NSDictionary)) { complete = false; continue; }
      const id = record.objectForKey('teamID');
      if (id.isNil() || !id.isKindOfClass($.NSString)) { complete = false; continue; }
      if (id.js === team) return 'present';
      if (!/^[A-Z0-9]{10}$/.test(id.js)) complete = false;
    }
  }
  return complete ? 'absent' : 'unknown';
}
