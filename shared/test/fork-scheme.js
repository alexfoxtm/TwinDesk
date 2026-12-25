// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// Parse the scheme registration positions in Android and iOS. The Mac fork identity and URL
// dispatch checks live in mac/test/fork-identity.js and mac/test/fork-links.js.
// Run with: node shared/test/fork-scheme.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const FORK_SCHEME = 'twindesk';

function problem(file, line, message) {
  return line ? `${file}:${line} ${message}` : `${file} ${message}`;
}

function unique(list) {
  return [...new Set(list)];
}

function lineAt(source, index) {
  return source.slice(0, index).split('\n').length;
}

function normalise(value) {
  return String(value).trim().toLowerCase();
}

// ---------------------------------------------------------------- XML

function decodeXml(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'amp') return '&';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      if (Number.isFinite(code)) return String.fromCodePoint(code);
    }
    return match;
  });
}

function localName(name) {
  return name.split(':').pop().toLowerCase();
}

// A tiny, fail-closed XML parser. Every `<` must be a comment, a processing instruction, CDATA,
// a declaration, a matching close tag, or a well-formed open tag.
function parseXml(source) {
  const root = { name: '#document', attrs: [], children: [], text: '', line: 1 };
  const stack = [root];
  const length = source.length;
  let i = 0;

  const fail = (message, at) => {
    const err = new Error(message);
    err.line = lineAt(source, at === undefined ? i : at);
    throw err;
  };

  while (i < length) {
    const open = source.indexOf('<', i);
    if (open === -1) {
      stack[stack.length - 1].text += decodeXml(source.slice(i));
      break;
    }
    if (open > i) stack[stack.length - 1].text += decodeXml(source.slice(i, open));
    i = open;

    if (source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4);
      if (end === -1) fail('unclosed comment');
      i = end + 3;
    } else if (source.startsWith('<?', i)) {
      const end = source.indexOf('?>', i + 2);
      if (end === -1) fail('unclosed processing instruction');
      i = end + 2;
    } else if (source.startsWith('<![CDATA[', i)) {
      const end = source.indexOf(']]>', i + 9);
      if (end === -1) fail('unclosed CDATA');
      stack[stack.length - 1].text += source.slice(i + 9, end);
      i = end + 3;
    } else if (source.startsWith('<!', i)) {
      const end = source.indexOf('>', i + 2);
      if (end === -1) fail('unclosed declaration');
      i = end + 1;
    } else if (source.startsWith('</', i)) {
      const match = /^<\/\s*([A-Za-z_][\w.:-]*)\s*>/.exec(source.slice(i));
      if (!match) fail('bad close tag');
      const top = stack[stack.length - 1];
      if (stack.length === 1 || localName(top.name) !== localName(match[1])) {
        fail(`mismatched close tag </${match[1]}>`);
      }
      stack.pop();
      i += match[0].length;
    } else {
      const match = /^<([A-Za-z_][\w.:-]*)/.exec(source.slice(i));
      if (!match) fail('bad open tag');
      const name = match[1];
      let j = i + match[0].length;
      const attrs = [];
      let selfClose = false;
      for (;;) {
        while (j < length && /\s/.test(source[j])) j++;
        if (j >= length) fail('unclosed open tag', i);
        if (source[j] === '>') {
          j++;
          break;
        }
        if (source[j] === '/' && source[j + 1] === '>') {
          j += 2;
          selfClose = true;
          break;
        }
        const attr = /^([A-Za-z_][\w.:-]*)/.exec(source.slice(j));
        if (!attr) fail('bad attribute', j);
        const attrName = attr[1];
        j += attr[0].length;
        while (j < length && /\s/.test(source[j])) j++;
        if (source[j] !== '=') fail(`attribute ${attrName} has no value`, j);
        j++;
        while (j < length && /\s/.test(source[j])) j++;
        const quote = source[j];
        if (quote !== '"' && quote !== "'") fail(`attribute ${attrName} is not quoted`, j);
        const end = source.indexOf(quote, j + 1);
        if (end === -1) fail(`attribute ${attrName} is unclosed`, j);
        if (attrs.some((a) => localName(a.name) === localName(attrName))) fail(`duplicate attribute ${attrName}`, j);
        attrs.push({ name: attrName, value: decodeXml(source.slice(j + 1, end)) });
        j = end + 1;
      }
      const element = { name, attrs, children: [], text: '', line: lineAt(source, i), parent: stack[stack.length - 1] };
      stack[stack.length - 1].children.push(element);
      if (!selfClose) stack.push(element);
      i = j;
    }
  }

  if (stack.length !== 1) fail(`unclosed element <${stack[stack.length - 1].name}>`, length);
  return root;
}

function inside(element, name) {
  for (let node = element; node; node = node.parent) {
    if (localName(node.name) === name) return true;
  }
  return false;
}

function elements(node, out = []) {
  for (const child of node.children) {
    out.push(child);
    elements(child, out);
  }
  return out;
}

function attribute(element, name) {
  for (const attr of element.attrs) {
    if (localName(attr.name) === name) return attr.value;
  }
  return undefined;
}

function checkAndroidManifest(file, source) {
  let root;
  try {
    root = parseXml(source);
  } catch (err) {
    return [problem(file, err.line, err.message)];
  }
  const problems = [];
  const schemes = [];
  for (const element of elements(root)) {
    // <queries> tells Android which other apps this one may see. android:scheme="package"
    // there is the settings details intent, not a URL scheme TwinDesk registers.
    if (inside(element, 'queries')) continue;
    for (const attr of element.attrs) {
      if (localName(attr.name) !== 'scheme') continue;
      schemes.push(normalise(attr.value));
      if (normalise(attr.value) !== FORK_SCHEME) {
        problems.push(problem(file, element.line, `registers scheme ${JSON.stringify(attr.value)}`));
      }
    }
  }
  if (schemes.length === 0) problems.push(problem(file, null, 'no longer registers the fork URL scheme'));
  return unique(problems);
}

function checkInfoPlist(file, source) {
  let root;
  try {
    root = parseXml(source);
  } catch (err) {
    return [problem(file, err.line, err.message)];
  }
  const app = root.children[0]?.children[0];
  if (root.children.length !== 1 || root.children[0].name !== 'plist' || app?.name !== 'dict') {
    return [problem(file, null, 'expected an app plist dictionary')];
  }
  const problems = [];
  let found = 0;
  const types = app.children.findIndex(entry => entry.name === 'key' && entry.text.trim() === 'CFBundleURLTypes');
  if (types < 0 || app.children[types + 1]?.name !== 'array') return [problem(file, null, 'missing CFBundleURLTypes array')];
  for (const dict of app.children[types + 1].children) {
    if (localName(dict.name) !== 'dict') continue;
    for (let i = 0; i < dict.children.length; i++) {
      const child = dict.children[i];
      if (localName(child.name) !== 'key' || child.text.trim() !== 'CFBundleURLSchemes') continue;
      const next = dict.children[i + 1];
      if (!next || localName(next.name) !== 'array') {
        problems.push(problem(file, child.line, 'CFBundleURLSchemes is not followed by an array'));
        continue;
      }
      for (const entry of next.children) {
        if (localName(entry.name) !== 'string') {
          problems.push(problem(file, entry.line, 'CFBundleURLSchemes contains a non-string'));
          continue;
        }
        found++;
        const scheme = normalise(entry.text);
        if (scheme !== FORK_SCHEME) {
          problems.push(problem(file, entry.line, `registers scheme ${JSON.stringify(entry.text.trim())}`));
        }
      }
    }
  }
  if (found !== 1) problems.push(problem(file, null, 'expected exactly one pairing scheme'));
  return unique(problems);
}

// ---------------------------------------------------------------- the files

const FILES = {
  'android/app/src/main/AndroidManifest.xml': (src) => checkAndroidManifest('android/app/src/main/AndroidManifest.xml', src),
  'ios/TwinDesk/Info.plist': (src) => checkInfoPlist('ios/TwinDesk/Info.plist', src),
};

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function check(rel, source) {
  return FILES[rel](source);
}

if (require.main === module) {
  // ---------------------------------------------------------------- fixtures

  function insertAfter(source, anchor, text) {
    assert.ok(source.includes(anchor), `anchor missing: ${anchor}`);
    return source.replace(anchor, anchor + text);
  }

  function replaceOnce(source, from, to) {
    assert.ok(source.includes(from), `fixture text missing: ${from}`);
    return source.replace(from, to);
  }

  function mustFail(label, problems) {
    assert.ok(problems.length > 0, `fixture did not fail: ${label}`);
  }

  function mustPass(label, problems) {
    assert.deepStrictEqual(problems, [], `fixture failed: ${label}: ${problems.join(' | ')}`);
  }

  const androidSrc = read('android/app/src/main/AndroidManifest.xml');
  const plistSrc = read('ios/TwinDesk/Info.plist');

  for (const rel of Object.keys(FILES)) mustPass(rel, check(rel, read(rel)));

  const project = read('ios/project.yml');
  const base = 'io.github.alexfoxtm.twindesk.ios';
  for (const [target, suffix, label] of [
    ['TwinDesk', '', 'TwinDesk'],
    ['Share', '.share', 'Send to Computer'],
    ['Broadcast', '.broadcast', 'TwinDesk'],
  ]) {
    const block = project.split(`\n  ${target}:\n`)[1].split(/\n  \w+:/)[0];
    assert.strictEqual(block.match(/^ +PRODUCT_BUNDLE_IDENTIFIER: (.+)$/m)[1], base + suffix);
    const plist = read(`ios/${target}/Info.plist`);
    assert.strictEqual(plist.match(/<key>CFBundleDisplayName<\/key>\s*<string>([^<]+)<\/string>/)[1], label);
    assert.match(plist, /<key>CFBundleIdentifier<\/key>\s*<string>\$\(PRODUCT_BUNDLE_IDENTIFIER\)<\/string>/);
  }
  const provision = read('mac/ios-provision/project.yml');
  const xcode = read('mac/ios-provision/TwinDeskProvision.xcodeproj/project.pbxproj');
  const expected = [base, base + '.broadcast', base + '.share'];
  assert.deepStrictEqual([...provision.matchAll(/PRODUCT_BUNDLE_IDENTIFIER: (.+)/g)].map(m => m[1]).sort(), expected);
  assert.deepStrictEqual([...xcode.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g)].map(m => m[1]).sort(), [...expected, ...expected].sort());
  for (const [sender, receiver, port] of [['Broadcast/SampleHandler', 'Mirror', 47832], ['Share/ShareViewController', 'ShareIn', 47833]]) {
    assert.ok(read(`ios/${sender}.swift`).includes(`NWConnection(host: "127.0.0.1", port: ${port}, using: .tcp)`));
    const listener = read(`ios/TwinDesk/Core/${receiver}.swift`);
    assert.ok(listener.includes(`static let port: UInt16 = ${port}`));
    assert.ok(listener.includes('requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: Self.port)!)'));
  }
  assert.ok(read('ios/TwinDesk/App/TwinDeskApp.swift').includes('.onOpenURL { core.openURL($0) }'));
  assert.ok(read('ios/TwinDesk/Core/Core.swift').includes('guard url.scheme == "twindesk", url.host == "pair"'));
  const home = read('ios/TwinDesk/UI/HomeView.swift');
  assert.match(home, /guard showing, core\.openScannedURL\(url\) else/);
  assert.match(home, /url\.scheme == "twindesk", url\.host == "pair" else \{ continue \}/);
  assert.ok(home.includes('core.pairAddress(trimmedAddress)'));

  // Reject extra schemes and missing registration.
  mustFail('12 android MacShare', check('android/app/src/main/AndroidManifest.xml', insertAfter(androidSrc, '<data android:scheme="twindesk" android:host="pair" />', "\n                <data android:scheme='MacShare' />")));
  mustFail('12 android intent-filter package', check('android/app/src/main/AndroidManifest.xml', insertAfter(androidSrc, '<data android:scheme="twindesk" android:host="pair" />', '\n                <data android:scheme="package" />')));
  mustFail('12 android removed', check('android/app/src/main/AndroidManifest.xml', replaceOnce(androidSrc, '<data android:scheme="twindesk" android:host="pair" />', '')));
  mustFail('12 plist added', check('ios/TwinDesk/Info.plist', replaceOnce(plistSrc, '<string>twindesk</string>', '<string>\n\t\t\t\tMACSHARE\n\t\t\t</string>')));
  mustFail('12 plist removed', check('ios/TwinDesk/Info.plist', replaceOnce(plistSrc, '<string>twindesk</string>', '')));

  // A file that does not parse fails with its file name, and is not skipped.
  const PARSE_ERRORS = [
    ['android/app/src/main/AndroidManifest.xml', (src) => src + '<'],
    ['ios/TwinDesk/Info.plist', (src) => src + '<'],
  ];
  for (const [rel, mutate] of PARSE_ERRORS) {
    const problems = check(rel, mutate(read(rel)));
    assert.ok(problems.length > 0, `parse error did not fail: ${rel}`);
    assert.ok(problems.some((entry) => entry.startsWith(rel)), `parse error does not name ${rel}: ${problems.join(' | ')}`);
  }

  console.log('fork-scheme: ok');
}

module.exports = {
  FILES,
  check,
  checkAndroidManifest,
  checkInfoPlist,
};
