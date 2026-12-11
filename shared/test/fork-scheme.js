// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// The fork registers its own URL scheme and leaves upstream macshare:// unregistered. This parses the
// Windows, Linux, iOS, Android and Store registration points instead of searching their text: each
// regex spelling we searched for was followed by another one, so the check reads scheme values from
// the positions that register them. It fails if a registering site's scheme set is not exactly
// { twindesk }, if a Linux file that must register nothing gains a scheme position, and on every
// parse error and unresolved argument (fail closed).
// mac/test/fork-identity.js covers the Mac; this file is the hosted copy for the other platforms.
// Run with: node shared/test/fork-scheme.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const ROOT = path.join(__dirname, '..', '..');
const TARGET_CALL = 'setAsDefaultProtocolClient';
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

// ---------------------------------------------------------------- JavaScript

function parseJs(source) {
  return acorn.parse(source, {
    ecmaVersion: 'latest',
    sourceType: 'script',
    allowHashBang: true,
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    locations: true,
  });
}

function walk(node, fn) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, fn);
    return;
  }
  if (typeof node.type === 'string') fn(node);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'range') continue;
    const value = node[key];
    if (value && typeof value === 'object') walk(value, fn);
  }
}

// The name at a property position, when it is written statically: an identifier, a string literal,
// or a template with no expressions. `computed` says whether the position uses brackets.
function staticName(node, computed) {
  if (!node) return null;
  if (!computed) {
    if (node.type === 'Identifier') return node.name;
    if (node.type === 'Literal') return String(node.value);
    return null;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return null;
}

function schemeSet(values) {
  return [...new Set(values.map(normalise))].sort();
}

// A registering site: every direct setAsDefaultProtocolClient call must resolve to exactly { twindesk },
// and the name may not be referenced in any other way (destructuring, .call, .bind, Reflect.apply).
function checkRegisteringJs(file, source) {
  let ast;
  try {
    ast = parseJs(source);
  } catch (err) {
    return [problem(file, err.loc && err.loc.line, err.message)];
  }

  const declarators = new Map();
  const calls = [];
  const references = new Set();
  const bindingCount = new Map(); // name -> number of declaration sites in the file
  const rebound = new Set();      // names that are ever assigned, updated, or used as a parameter
  let dynamicScope = false;       // a with statement or a direct eval makes every name unknowable

  // Identifier names a binding or assignment pattern introduces. A MemberExpression target binds no name.
  function patternNames(pattern, out) {
    if (!pattern) return out;
    if (pattern.type === 'Identifier') out.push(pattern.name);
    else if (pattern.type === 'ObjectPattern') for (const prop of pattern.properties) patternNames(prop.type === 'RestElement' ? prop.argument : prop.value, out);
    else if (pattern.type === 'ArrayPattern') for (const el of pattern.elements) patternNames(el, out);
    else if (pattern.type === 'AssignmentPattern') patternNames(pattern.left, out);
    else if (pattern.type === 'RestElement') patternNames(pattern.argument, out);
    return out;
  }
  const bind = (name) => bindingCount.set(name, (bindingCount.get(name) || 0) + 1);

  walk(ast, (node) => {
    if (node.type === 'VariableDeclarator') for (const name of patternNames(node.id, [])) bind(name);
    if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration' ||
         node.type === 'FunctionExpression' || node.type === 'ClassExpression') && node.id) bind(node.id.name);
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression')
      for (const param of node.params) for (const name of patternNames(param, [])) rebound.add(name);
    if (node.type === 'CatchClause') for (const name of patternNames(node.param, [])) rebound.add(name);
    if (node.type === 'AssignmentExpression') for (const name of patternNames(node.left, [])) rebound.add(name);
    if (node.type === 'UpdateExpression') for (const name of patternNames(node.argument, [])) rebound.add(name);
    if ((node.type === 'ForInStatement' || node.type === 'ForOfStatement') && node.left.type !== 'VariableDeclaration')
      for (const name of patternNames(node.left, [])) rebound.add(name);
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
      if (!declarators.has(node.id.name)) declarators.set(node.id.name, []);
      declarators.get(node.id.name).push(node.init);
    }
    if (node.type === 'Identifier' && node.name === TARGET_CALL) references.add(node);
    if (node.type === 'Literal' && node.value === TARGET_CALL) references.add(node);
    if (node.type === 'TemplateLiteral' && node.expressions.length === 0 && node.quasis[0].value.cooked === TARGET_CALL) references.add(node);
    if (node.type === 'MemberExpression' && staticName(node.property, node.computed) === TARGET_CALL) references.add(node.property);
    if (node.type === 'Property' && staticName(node.key, node.computed) === TARGET_CALL) references.add(node.key);
    if (node.type === 'CallExpression') {
      const callee = node.callee;
      const direct =
        (callee.type === 'Identifier' && callee.name === TARGET_CALL) ||
        (callee.type === 'MemberExpression' && staticName(callee.property, callee.computed) === TARGET_CALL);
      if (direct) calls.push(node);
    }
    // `with` adds an object to the scope chain, and a direct eval() can declare anything in it, so no
    // name a call sees is trustworthy after either appears. Only the AST forms count: a string
    // "eval", a member .eval, new Function, and (0, eval)() are not a direct eval.
    if (node.type === 'WithStatement') dynamicScope = true;
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'eval') dynamicScope = true;
  });

  const problems = [];
  const allowed = new Set();
  for (const call of calls) {
    if (call.callee.type === 'Identifier') allowed.add(call.callee);
    else allowed.add(call.callee.property);
  }
  for (const ref of references) {
    if (allowed.has(ref)) continue;
    problems.push(problem(file, ref.loc.start.line, `${TARGET_CALL} is used in a way the scan cannot read`));
  }

  function resolve(node, seen) {
    if (!node) return { values: [], unresolved: true };
    if (node.type === 'Literal' && typeof node.value === 'string') return { values: [node.value], unresolved: false };
    if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return { values: [node.quasis[0].value.cooked], unresolved: false };
    if (node.type === 'Identifier') {
      // A file with `with` or a direct eval can change what this name means at runtime, so it is
      // unresolved even when it is declared once and never re-bound.
      if (dynamicScope) return { values: [], unresolved: true };
      if (seen.has(node.name)) return { values: [], unresolved: true };
      // A name that is re-bound anywhere, or bound other than exactly once, cannot be read from its
      // declaration: a later assignment, a parameter, or a second declaration may be what the call sees.
      if (rebound.has(node.name) || bindingCount.get(node.name) !== 1) return { values: [], unresolved: true };
      const inits = declarators.get(node.name);
      if (!inits || inits.length === 0) return { values: [], unresolved: true };
      const next = new Set(seen);
      next.add(node.name);
      let values = [];
      let unresolved = false;
      for (const init of inits) {
        const part = resolve(init, next);
        values = values.concat(part.values);
        unresolved = unresolved || part.unresolved;
      }
      return { values, unresolved };
    }
    if (node.type === 'LogicalExpression' && (node.operator === '||' || node.operator === '??')) {
      const left = resolve(node.left, seen);
      const right = resolve(node.right, seen);
      return { values: left.values.concat(right.values), unresolved: left.unresolved || right.unresolved };
    }
    if (node.type === 'ConditionalExpression') {
      const yes = resolve(node.consequent, seen);
      const no = resolve(node.alternate, seen);
      return { values: yes.values.concat(no.values), unresolved: yes.unresolved || no.unresolved };
    }
    return { values: [], unresolved: true };
  }

  const seenSchemes = [];
  for (const call of calls) {
    const line = call.loc.start.line;
    const result = resolve(call.arguments[0], new Set());
    if (result.unresolved) {
      problems.push(problem(file, line, `cannot resolve the ${TARGET_CALL} scheme argument`));
      continue;
    }
    seenSchemes.push(...result.values);
    const set = schemeSet(result.values);
    if (set.length !== 1 || set[0] !== FORK_SCHEME) {
      problems.push(problem(file, line, `${TARGET_CALL} resolves to ${JSON.stringify(set)}, not ["${FORK_SCHEME}"]`));
    }
  }
  if (calls.length === 0) problems.push(problem(file, null, 'no longer registers the fork URL scheme'));
  return unique(problems);
}

// A file that must register no scheme: any scheme position fails, whatever it names.
function checkLinuxJs(file, source) {
  let ast;
  try {
    ast = parseJs(source);
  } catch (err) {
    return [problem(file, err.loc && err.loc.line, err.message)];
  }

  const problems = [];
  const banned = new Set(['protocols', 'schemes', 'extends']);

  function checkString(value, line) {
    const lower = value.toLowerCase();
    if (lower === 'protocols' || lower === 'schemes') {
      problems.push(problem(file, line, `names the scheme key ${JSON.stringify(value)}`));
    }
    if (lower.includes('x-scheme-handler') || lower.includes('default-url-scheme-handler')) {
      problems.push(problem(file, line, `names a scheme-handler MIME type: ${JSON.stringify(value)}`));
    }
    if (value === TARGET_CALL) {
      problems.push(problem(file, line, `names ${TARGET_CALL}`));
    }
  }

  walk(ast, (node) => {
    const line = node.loc.start.line;
    if (node.type === 'Property') {
      const name = staticName(node.key, node.computed);
      if (name && banned.has(name.toLowerCase())) {
        let detail = '';
        if (name.toLowerCase() === 'schemes') {
          const strings = [];
          walk(node.value, (inner) => {
            if (inner.type === 'Literal' && typeof inner.value === 'string') strings.push(inner.value);
            if (inner.type === 'TemplateElement') strings.push(inner.value.cooked);
          });
          if (strings.length) detail = ` (${strings.join(', ')})`;
        }
        problems.push(problem(file, line, `has a ${JSON.stringify(name)} property${detail}`));
      }
    }
    if (node.type === 'MemberExpression') {
      const name = staticName(node.property, node.computed);
      if (name && banned.has(name.toLowerCase())) {
        problems.push(problem(file, line, `reads ${JSON.stringify(name)} from an object`));
      }
    }
    if (node.type === 'Literal' && typeof node.value === 'string') checkString(node.value, line);
    if (node.type === 'TemplateElement') checkString(node.value.cooked || node.value.raw, line);
    if (node.type === 'Identifier' && node.name === TARGET_CALL) {
      problems.push(problem(file, line, `names ${TARGET_CALL}`));
    }
  });

  return unique(problems);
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

function checkStoreManifest(file, source) {
  let root;
  try {
    root = parseXml(source);
  } catch (err) {
    return [problem(file, err.line, err.message)];
  }
  const problems = [];
  const names = [];
  for (const element of elements(root)) {
    if (localName(element.name) !== 'protocol') continue;
    const name = attribute(element, 'name');
    if (name === undefined) {
      problems.push(problem(file, element.line, 'protocol element has no Name'));
      continue;
    }
    names.push(normalise(name));
  }
  if (names.length === 0) problems.push(problem(file, null, 'no longer registers the fork URL scheme'));
  for (const name of names) {
    if (name !== FORK_SCHEME) problems.push(problem(file, null, `registers scheme ${JSON.stringify(name)}`));
  }
  return unique(problems);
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
  const problems = [];
  let found = 0;
  for (const dict of elements(root)) {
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
  if (found === 0) problems.push(problem(file, null, 'no longer registers the fork URL scheme'));
  return unique(problems);
}

// ---------------------------------------------------------------- desktop entry

function parseDesktopEntries(source) {
  const lines = source.split('\n');
  const groups = [];
  let group = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const number = i + 1;
    const isGroup = /^\[.*\]$/.test(line);
    if (group) {
      if (line === 'EOF' || isGroup) {
        group = null;
        if (line.toLowerCase() === '[desktop entry]') {
          group = { name: line, entries: [] };
          groups.push(group);
        }
        continue;
      }
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) {
        const err = new Error(`desktop entry line has no '=': ${JSON.stringify(line)}`);
        err.line = number;
        throw err;
      }
      const key = line.slice(0, eq).replace(/\[[^\]]*\]$/, '').trim();
      group.entries.push({ key, value: line.slice(eq + 1).trim(), line: number });
      continue;
    }
    if (line.toLowerCase() === '[desktop entry]') {
      group = { name: line, entries: [] };
      groups.push(group);
    }
  }
  return groups;
}

function checkFlake(file, source) {
  let groups;
  try {
    groups = parseDesktopEntries(source);
  } catch (err) {
    return [problem(file, err.line, err.message)];
  }
  const problems = [];
  for (const group of groups) {
    for (const entry of group.entries) {
      if (entry.key.toLowerCase() === 'mimetype') {
        problems.push(problem(file, entry.line, `desktop entry sets MimeType=${entry.value}`));
      }
    }
  }
  const lower = source.toLowerCase();
  for (const needle of ['x-scheme-handler', 'default-url-scheme-handler']) {
    let index = lower.indexOf(needle);
    while (index !== -1) {
      problems.push(problem(file, lineAt(source, index), `names ${needle}`));
      index = lower.indexOf(needle, index + 1);
    }
  }
  return unique(problems);
}

function checkPkgbuild(file, source) {
  const problems = [];
  const lower = source.toLowerCase();
  for (const needle of ['x-scheme-handler', 'default-url-scheme-handler']) {
    let index = lower.indexOf(needle);
    while (index !== -1) {
      problems.push(problem(file, lineAt(source, index), `names ${needle}`));
      index = lower.indexOf(needle, index + 1);
    }
  }
  return problems;
}

// ---------------------------------------------------------------- package and listing

function checkLinuxPackage(file, source) {
  let data;
  try {
    data = JSON.parse(source);
  } catch (err) {
    return [problem(file, null, err.message)];
  }
  if (data && Object.prototype.hasOwnProperty.call(data, 'build')) {
    return [problem(file, null, 'has a build key, which electron-builder merges into its config')];
  }
  return [];
}

function checkLinuxListing(entries) {
  return entries
    .filter((entry) => entry.startsWith('electron-builder.'))
    .map((entry) => problem('linux/', null, `${entry} is loaded by electron-builder`));
}

// ---------------------------------------------------------------- the files

const FILES = {
  'windows/main.js': (src) => checkRegisteringJs('windows/main.js', src),
  'windows/mesh/main.js': (src) => checkRegisteringJs('windows/mesh/main.js', src),
  'windows/installer/store-manifest.xml': (src) => checkStoreManifest('windows/installer/store-manifest.xml', src),
  'android/app/src/main/AndroidManifest.xml': (src) => checkAndroidManifest('android/app/src/main/AndroidManifest.xml', src),
  'ios/TwinDesk/Info.plist': (src) => checkInfoPlist('ios/TwinDesk/Info.plist', src),
  'linux/installer/build.js': (src) => checkLinuxJs('linux/installer/build.js', src),
  'linux/main.js': (src) => checkLinuxJs('linux/main.js', src),
  'linux/mesh/main.js': (src) => checkLinuxJs('linux/mesh/main.js', src),
  'linux/package.json': (src) => checkLinuxPackage('linux/package.json', src),
  'flake.nix': (src) => checkFlake('flake.nix', src),
  'linux/aur/PKGBUILD': (src) => checkPkgbuild('linux/aur/PKGBUILD', src),
};

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function check(rel, source) {
  return FILES[rel](source);
}

if (require.main === module) {
  // ---------------------------------------------------------------- fixtures

  function insertBefore(source, anchor, text) {
    assert.ok(source.includes(anchor), `anchor missing: ${anchor}`);
    return source.replace(anchor, text + anchor);
  }

  function insertAfter(source, anchor, text) {
    assert.ok(source.includes(anchor), `anchor missing: ${anchor}`);
    return source.replace(anchor, anchor + text);
  }

  function replaceOnce(source, from, to) {
    assert.ok(source.includes(from), `fixture text missing: ${from}`);
    return source.replace(from, to);
  }

  function append(source, text) {
    return `${source}\n${text}`;
  }

  function mustFail(label, problems) {
    assert.ok(problems.length > 0, `fixture did not fail: ${label}`);
  }

  function mustFailUnresolved(label, problems) {
    assert.ok(problems.some((entry) => entry.includes(`cannot resolve the ${TARGET_CALL} scheme argument`)), `fixture did not fail closed: ${label}: ${problems.join(' | ')}`);
  }

  function mustPass(label, problems) {
    assert.deepStrictEqual(problems, [], `fixture failed: ${label}: ${problems.join(' | ')}`);
  }

  const BUILD = 'linux/installer/build.js';
  const BUILD_ANCHOR = 'desktop: { entry:';
  const buildSrc = read(BUILD);
  const winSrc = read('windows/main.js');
  const storeSrc = read('windows/installer/store-manifest.xml');
  const androidSrc = read('android/app/src/main/AndroidManifest.xml');
  const plistSrc = read('ios/TwinDesk/Info.plist');

  // 14 first: the real files and the real listing pass.
  for (const rel of Object.keys(FILES)) mustPass(rel, check(rel, read(rel)));
  mustPass('linux listing', checkLinuxListing(fs.readdirSync(path.join(ROOT, 'linux'))));

  // 1. The round-3 line: a quoted key with a macshare scheme.
  mustFail('1 quoted protocols', check(BUILD, insertBefore(buildSrc, BUILD_ANCHOR, "'protocols': [{ 'name': 'MacShare', 'schemes': ['macshare'] }],")));

  // 2. An unquoted protocols key.
  mustFail('2 unquoted protocols', check(BUILD, insertBefore(buildSrc, BUILD_ANCHOR, "protocols: [{ name: 'MacShare', schemes: ['macshare'] }],")));

  // 3. A schemes key on its own, either quote.
  mustFail('3 schemes single', check(BUILD, insertBefore(buildSrc, BUILD_ANCHOR, "schemes: ['macshare'],")));
  mustFail('3 schemes double', check(BUILD, insertBefore(buildSrc, BUILD_ANCHOR, 'schemes: ["MacShare"],')));

  // 4. Double-quoted keys and computed keys.
  mustFail('4 quoted both', check(BUILD, insertBefore(buildSrc, BUILD_ANCHOR, '"protocols": [{ "schemes": ["MacShare"] }],')));
  mustFail('4 computed scheme', check(BUILD, insertBefore(buildSrc, BUILD_ANCHOR, "['protocols']: [{ [`schemes`]: ['macshare'] }],")));

  // 5. Any other scheme name still fails: a new scheme is added here on purpose.
  mustFail('5 example', check(BUILD, insertBefore(buildSrc, BUILD_ANCHOR, "protocols: [{ name: 'X', schemes: ['example'] }],")));
  mustFail('5 twindesk protocols', check(BUILD, insertBefore(buildSrc, BUILD_ANCHOR, "'protocols': [{ schemes: ['twindesk'] }],")));
  mustFail('5 twindesk schemes', check(BUILD, insertBefore(buildSrc, BUILD_ANCHOR, "'schemes': ['twindesk'],")));

  // 6. A key held in a variable, a MIME type, and extends.
  const buildWithK = insertBefore(insertBefore(buildSrc, 'async function main', "const K = 'protocols';\n"), BUILD_ANCHOR, '[K]: [],');
  mustFail('6 computed variable key', check(BUILD, buildWithK));
  mustFail('6 mimeTypes', check(BUILD, insertBefore(buildSrc, BUILD_ANCHOR, "mimeTypes: ['x-scheme-handler/macshare'],")));
  mustFail('6 extends', check(BUILD, insertBefore(buildSrc, BUILD_ANCHOR, "extends: 'other.yml',")));

  // 7. Linux main registers a scheme, directly or through xdg-settings.
  const linuxMainSrc = read('linux/main.js');
  mustFail('7 setAsDefaultProtocolClient', check('linux/main.js', append(linuxMainSrc, "app.setAsDefaultProtocolClient('twindesk');")));
  mustFail('7 xdg-settings', check('linux/main.js', append(linuxMainSrc, "execFile('xdg-settings', ['set', 'default-url-scheme-handler', 'macshare', 'twindesk.desktop']);")));

  // 8. A desktop entry MimeType in flake.nix and in the PKGBUILD.
  mustFail('8 flake MimeType', check('flake.nix', insertAfter(read('flake.nix'), 'Categories=Utility;', '\nMimeType=x-scheme-handler/twindesk;')));
  mustFail('8 PKGBUILD MimeType', check('linux/aur/PKGBUILD', append(read('linux/aur/PKGBUILD'), "echo 'MimeType=x-scheme-handler/macshare;' >> x.desktop")));

  // 9. A build key in linux/package.json, and an electron-builder config in the listing.
  const pkgSrc = read('linux/package.json');
  mustFail('9 package build', check('linux/package.json', replaceOnce(pkgSrc, '"name": "macshare-linux",', '"build": { "protocols": [{ "schemes": ["macshare"] }] },\n  "name": "macshare-linux",')));
  mustFail('9 listing', checkLinuxListing(['electron-builder.yml']));

  // 10. The Store manifest.
  mustFail('10 Name MacShare', check('windows/installer/store-manifest.xml', replaceOnce(storeSrc, 'Name="twindesk"', "Name='MacShare'")));
  mustFail('10 spaced attribute', check('windows/installer/store-manifest.xml', insertBefore(storeSrc, '</Extensions>', '<uap3:Extension Category="windows.protocol"><uap3:Protocol\n   Name = "macshare"/></uap3:Extension>')));
  mustFail('10 second namespace', check('windows/installer/store-manifest.xml', insertBefore(storeSrc, '</Extensions>', '<uap10:Extension Category="windows.protocol"><uap10:Protocol Name="macshare"/></uap10:Extension>')));
  mustFail('10 removed protocol', check('windows/installer/store-manifest.xml', replaceOnce(storeSrc, 'Name="twindesk"', 'Name="other"')));
  mustFail('10 malformed tag', check('windows/installer/store-manifest.xml', replaceOnce(storeSrc, 'Name="twindesk" Parameters=', 'Name="twindesk" broken Parameters=')));

  // 11. Windows main.
  mustFail('11 variable scheme', check('windows/main.js', append(winSrc, "const SCHEME_X = 'macshare';\napp.setAsDefaultProtocolClient(SCHEME_X);")));
  mustFail('11 unresolved or', check('windows/main.js', append(winSrc, "app.setAsDefaultProtocolClient(process.env.PROTO || 'macshare');")));
  mustFail('11 computed member', check('windows/main.js', append(winSrc, "app['setAsDefaultProtocolClient']('MacShare');")));
  mustFail('11 destructured', check('windows/main.js', append(winSrc, 'const { setAsDefaultProtocolClient: reg } = app;')));
  // The review's reassignment: the declared value is not what the call sees.
  mustFailUnresolved('11 reassigned', check('windows/main.js', append(winSrc, "let FORK_P = 'twindesk';\nFORK_P = 'macshare';\napp.setAsDefaultProtocolClient(FORK_P);")));
  // A parameter shadowing an outer const.
  mustFailUnresolved('11 parameter shadow', check('windows/main.js', append(winSrc, "const FORK_P = 'twindesk';\nfunction forkF(FORK_P) { app.setAsDefaultProtocolClient(FORK_P); }\nforkF('macshare');")));
  mustFailUnresolved('11 catch parameter', check('windows/main.js', append(winSrc, "const FORK_P = 'twindesk';\ntry { throw 'macshare'; } catch (FORK_P) { app.setAsDefaultProtocolClient(FORK_P); }")));
  mustFailUnresolved('11 for-of target', check('windows/main.js', append(winSrc, "let FORK_P = 'twindesk';\nfor (FORK_P of ['macshare']) app.setAsDefaultProtocolClient(FORK_P);")));
  mustFailUnresolved('11 destructuring assignment', check('windows/main.js', append(winSrc, "let FORK_P = 'twindesk';\n[FORK_P] = ['macshare'];\napp.setAsDefaultProtocolClient(FORK_P);")));
  mustFailUnresolved('11 block redeclare', check('windows/main.js', append(winSrc, "const FORK_P = 'twindesk';\n{ const FORK_P = 'macshare'; app.setAsDefaultProtocolClient(FORK_P); }")));
  mustFailUnresolved('11 destructured redeclare', check('windows/main.js', append(winSrc, "const FORK_P = 'twindesk';\n{ const { FORK_P } = { FORK_P: 'macshare' }; app.setAsDefaultProtocolClient(FORK_P); }")));
  // Declared once and never re-bound still resolves.
  mustPass('11 declared once', check('windows/main.js', append(winSrc, "const FORK_P = 'twindesk';\napp.setAsDefaultProtocolClient(FORK_P);")));
  // `with` and a direct eval can change what even a once-declared name means.
  mustFailUnresolved('11 with statement', check('windows/main.js', append(winSrc, "with ({}) { void 0; }\nconst FORK_P = 'twindesk';\napp.setAsDefaultProtocolClient(FORK_P);")));
  mustFailUnresolved('11 direct eval', check('windows/main.js', append(winSrc, "const FORK_P = 'twindesk';\neval('1');\napp.setAsDefaultProtocolClient(FORK_P);")));
  const withoutCalls = winSrc.replace(/app\.setAsDefaultProtocolClient\('twindesk'[^;]*\);/g, 'void 0;');
  assert.notStrictEqual(withoutCalls, winSrc, 'fixture found no Windows registration to remove');
  mustFail('11 removed calls', check('windows/main.js', withoutCalls));

  // 12. Android and Info.plist.
  mustFail('12 android MacShare', check('android/app/src/main/AndroidManifest.xml', insertAfter(androidSrc, '<data android:scheme="twindesk" android:host="pair" />', "\n                <data android:scheme='MacShare' />")));
  mustFail('12 android intent-filter package', check('android/app/src/main/AndroidManifest.xml', insertAfter(androidSrc, '<data android:scheme="twindesk" android:host="pair" />', '\n                <data android:scheme="package" />')));
  mustFail('12 android removed', check('android/app/src/main/AndroidManifest.xml', replaceOnce(androidSrc, '<data android:scheme="twindesk" android:host="pair" />', '')));
  mustFail('12 plist added', check('ios/TwinDesk/Info.plist', replaceOnce(plistSrc, '<string>twindesk</string>', '<string>\n\t\t\t\tMACSHARE\n\t\t\t</string>')));
  mustFail('12 plist removed', check('ios/TwinDesk/Info.plist', replaceOnce(plistSrc, '<string>twindesk</string>', '')));

  // 13. A file that does not parse fails with its file name, and is not skipped.
  const PARSE_ERRORS = [
    ['windows/main.js', (src) => append(src, 'function (')],
    ['windows/mesh/main.js', (src) => append(src, 'function (')],
    ['linux/main.js', (src) => append(src, 'function (')],
    ['linux/mesh/main.js', (src) => append(src, 'function (')],
    ['linux/installer/build.js', (src) => append(src, 'function (')],
    ['windows/installer/store-manifest.xml', (src) => append(src, '<')],
    ['android/app/src/main/AndroidManifest.xml', (src) => append(src, '<')],
    ['ios/TwinDesk/Info.plist', (src) => append(src, '<')],
    ['linux/package.json', (src) => src.replace(/}\s*$/, '')],
    ['flake.nix', (src) => insertAfter(src, 'Categories=Utility;', '\nthis line has no equals')],
  ];
  for (const [rel, mutate] of PARSE_ERRORS) {
    const problems = check(rel, mutate(read(rel)));
    assert.ok(problems.length > 0, `parse error did not fail: ${rel}`);
    assert.ok(problems.some((entry) => entry.startsWith(rel)), `parse error does not name ${rel}: ${problems.join(' | ')}`);
  }

  // 15. The old name outside a scheme position passes.
  for (const snippet of ["appId: 'org.macshare.windows',", "appId: 'org.macshare.linux',"]) {
    mustPass(`15 build ${snippet}`, check(BUILD, insertAfter(buildSrc, 'config: {', `\n      ${snippet}`)));
    mustPass(`15 windows ${snippet}`, check('windows/main.js', append(winSrc, `const _fixture = { ${snippet} };`)));
  }
  for (const snippet of ["path.join(app.getPath('appData'), 'MacShare')", "'macshare-winhelper.exe'"]) {
    mustPass(`15 build ${snippet}`, check(BUILD, append(buildSrc, `void (${snippet});`)));
    mustPass(`15 windows ${snippet}`, check('windows/main.js', append(winSrc, `void (${snippet});`)));
  }

  // 16. A URL in a string is not a scheme position.
  for (const url of ["'twindesk://pair'", "'alexfoxtm-twindesk://pair'"]) {
    mustPass(`16 windows ${url}`, check('windows/main.js', append(winSrc, `void (${url});`)));
    mustPass(`16 linux ${url}`, check('linux/main.js', append(linuxMainSrc, `void (${url});`)));
  }

  // 17. A variable named schemes is neither a property key nor the string 'schemes'.
  mustPass('17 build schemes variable', check(BUILD, append(buildSrc, "const schemes = ['twindesk'];")));
  mustPass('17 windows schemes variable', check('windows/main.js', append(winSrc, "const schemes = ['twindesk'];")));

  console.log('fork-scheme: ok');
}

module.exports = {
  FILES,
  check,
  checkRegisteringJs,
  checkLinuxJs,
  checkStoreManifest,
  checkAndroidManifest,
  checkInfoPlist,
  checkFlake,
  checkPkgbuild,
  checkLinuxPackage,
  checkLinuxListing,
};
