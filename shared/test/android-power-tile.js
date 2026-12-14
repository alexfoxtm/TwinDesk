// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Quick Settings power tile has two halves that must move together: the <service>
// Android binds from AndroidManifest.xml, and the PowerTile in Services.kt that answers
// the tap. A change to either half alone fails here.
// Run with: node shared/test/android-power-tile.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const MANIFEST = 'android/app/src/main/AndroidManifest.xml';
const SERVICES = 'android/app/src/main/java/com/twindesk/android/Services.kt';
const COMPONENT = '.PowerTile'; // resolved against the Kotlin package
const TILE_ACTION = 'android.service.quicksettings.action.QS_TILE';
const TILE_PERMISSION = 'android.permission.BIND_QUICK_SETTINGS_TILE';
const TOGGLEABLE = 'android.service.quicksettings.TOGGLEABLE_TILE';

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function lineAt(source, index) {
  return source.slice(0, index).split('\n').length;
}

function problem(file, line, message) {
  return line ? `${file}:${line} ${message}` : `${file} ${message}`;
}

// ---------------------------------------------------------------- XML
//
// The fail-closed XML parser is the one shared/test/fork-scheme.js uses, copied here because
// that file does not export it and this test must run with plain `node` and no packages.
// Every `<` must be a comment, a processing instruction, CDATA, a declaration, a matching
// close tag, or a well-formed open tag. Attributes may use either quote, and comments are
// skipped, so `</service>` inside a comment cannot end an element.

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

function parseXml(source) {
  const root = { name: '#document', attrs: [], children: [], text: '', line: 1, start: 0, end: source.length };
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
      top.end = i + match[0].length;
      i += match[0].length;
    } else {
      const match = /^<([A-Za-z_][\w.:-]*)/.exec(source.slice(i));
      if (!match) fail('bad open tag');
      const name = match[1];
      const start = i;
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
      const element = { name, attrs, children: [], text: '', line: lineAt(source, start), start, end: j, parent: stack[stack.length - 1] };
      stack[stack.length - 1].children.push(element);
      if (!selfClose) stack.push(element);
      i = j;
    }
  }

  if (stack.length !== 1) fail(`unclosed element <${stack[stack.length - 1].name}>`, length);
  return root;
}

function elements(node, out = []) {
  for (const child of node.children) {
    out.push(child);
    elements(child, out);
  }
  return out;
}

// The exact namespaced attribute, as Android reads it (android:name, not any :name).
function androidAttr(element, name) {
  const attr = element.attrs.find((entry) => entry.name === `android:${name}`);
  return attr ? attr.value : undefined;
}

// ---------------------------------------------------------------- Kotlin

// The contents of the brace block that opens at `open`, matched by depth.
function braceBlock(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i);
  }
  return null;
}

function resolveComponent(pkg, name) {
  if (!pkg) return name;
  if (name.startsWith('.')) return pkg + name;
  if (!name.includes('.')) return `${pkg}.${name}`;
  return name;
}

function check(manifest, services) {
  const problems = [];
  const pkg = /^package\s+([\w.]+)\s*$/m.exec(services)?.[1] || null;
  if (!pkg) problems.push(problem(SERVICES, null, 'no package declaration'));
  const component = pkg ? `${pkg}.PowerTile` : COMPONENT;

  // Services.kt: the class and what its tap does.
  const tile = /class\s+PowerTile\s*:\s*TileService\s*\(\s*\)\s*\{/.exec(services);
  if (!tile) {
    problems.push(problem(SERVICES, null, 'no class PowerTile : TileService()'));
  } else {
    const line = lineAt(services, tile.index);
    const body = braceBlock(services, tile.index + tile[0].length - 1);
    if (body === null) {
      problems.push(problem(SERVICES, line, 'PowerTile body is unclosed'));
    } else {
      if (!/override\s+fun\s+onStartListening\s*\(\s*\)/.test(body)) problems.push(problem(SERVICES, line, 'PowerTile does not override onStartListening()'));
      const click = /override\s+fun\s+onClick\s*\(\s*\)\s*\{/.exec(body);
      const tap = click ? braceBlock(body, click.index + click[0].length - 1) : null;
      if (!click) problems.push(problem(SERVICES, line, 'PowerTile does not override onClick()'));
      else if (tap === null) problems.push(problem(SERVICES, line, 'PowerTile onClick() is unclosed'));
      else {
        for (const [snippet, why] of [
          ['exitTwinDesk(this, core)', 'Off no longer runs Exit (the service and its notification must stop)'],
          ['startForegroundService(Intent(this, TwinService::class.java))', 'On no longer starts TwinService'],
          ['startActivityAndCollapse', 'the fallback no longer opens the app when Android refuses a tile start'],
          ['MainActivity::class.java', 'the fallback no longer opens MainActivity'],
        ]) {
          if (!tap.includes(snippet)) problems.push(problem(SERVICES, line, `onClick(): ${why}; missing ${snippet}`));
        }
      }
    }
  }

  // AndroidManifest.xml: the service Android binds for that class.
  let root;
  try {
    root = parseXml(manifest);
  } catch (err) {
    problems.push(problem(MANIFEST, err.line, err.message));
    return problems;
  }
  const declared = elements(root)
    .filter((element) => localName(element.name) === 'service')
    .filter((element) => resolveComponent(pkg, androidAttr(element, 'name') || '') === component);
  if (declared.length !== 1) {
    problems.push(problem(MANIFEST, null, declared.length
      ? `${declared.length} services declare ${component}`
      : `no <service> declares ${component} (${COMPONENT} in package ${pkg})`));
  }
  for (const block of declared) {
    const line = block.line;
    if (androidAttr(block, 'exported') !== 'true') problems.push(problem(MANIFEST, line, 'tile service must be exported for the system to bind it'));
    if (androidAttr(block, 'permission') !== TILE_PERMISSION) problems.push(problem(MANIFEST, line, `tile service permission must be ${TILE_PERMISSION}`));
    const actions = block.children
      .filter((child) => localName(child.name) === 'intent-filter')
      .flatMap((filter) => filter.children.filter((child) => localName(child.name) === 'action'))
      .map((action) => androidAttr(action, 'name'));
    // A tile service may declare more than one filter or action; what matters is that the
    // tile action is among them.
    if (!actions.includes(TILE_ACTION)) problems.push(problem(MANIFEST, line, `tile intent-filter must declare ${TILE_ACTION}, not ${JSON.stringify(actions)}`));
    const toggle = elements(block).find((element) => localName(element.name) === 'meta-data' && androidAttr(element, 'name') === TOGGLEABLE);
    if (!toggle || androidAttr(toggle, 'value') !== 'true') problems.push(problem(MANIFEST, line, `tile must declare ${TOGGLEABLE}=true`));
  }
  return problems;
}

if (require.main === module) {
  const manifest = read(MANIFEST);
  const services = read(SERVICES);

  assert.deepStrictEqual(check(manifest, services), []);

  function mustFail(label, [m, s]) {
    const problems = check(m, s);
    assert.ok(problems.length > 0, `fixture did not fail: ${label}`);
  }

  function mustPass(label, [m, s]) {
    assert.deepStrictEqual(check(m, s), [], `fixture did not pass: ${label}`);
  }

  // The one tile <service> element, located by the parser rather than by text.
  function tileService(source) {
    const root = parseXml(source);
    const found = elements(root).filter((element) => localName(element.name) === 'service' && androidAttr(element, 'name') === COMPONENT);
    assert.strictEqual(found.length, 1, 'fixture: expected exactly one PowerTile service');
    return found[0];
  }

  function withTileService(source, change) {
    const block = tileService(source);
    const text = source.slice(block.start, block.end);
    const changed = change(text);
    assert.notStrictEqual(changed, text, 'fixture did not change the tile service');
    return source.slice(0, block.start) + changed + source.slice(block.end);
  }

  function withPowerTile(source, change) {
    const match = /class\s+PowerTile\s*:\s*TileService\s*\(\s*\)\s*\{/.exec(source);
    assert.ok(match, 'fixture: PowerTile not found');
    const open = match.index + match[0].length - 1;
    const body = braceBlock(source, open);
    assert.notStrictEqual(body, null, 'fixture: PowerTile is unclosed');
    const changed = change(body);
    assert.notStrictEqual(changed, body, 'fixture did not change PowerTile');
    return source.slice(0, open + 1) + changed + source.slice(open + 1 + body.length);
  }

  // Each half alone: the manifest mutants leave Services.kt as it is, and the Kotlin
  // mutants leave the manifest as it is.
  mustFail('manifest: tile service removed', [withTileService(manifest, () => ''), services]);
  mustFail('manifest: component renamed', [withTileService(manifest, (t) => t.replace(`android:name="${COMPONENT}"`, 'android:name=".ClipTile"')), services]);
  mustFail('manifest: permission dropped', [withTileService(manifest, (t) => t.replace(`android:permission="${TILE_PERMISSION}"`, '')), services]);
  mustFail('manifest: tile action renamed', [withTileService(manifest, (t) => t.replace(TILE_ACTION, `${TILE_ACTION}_OLD`)), services]);
  mustFail('manifest: not exported', [withTileService(manifest, (t) => t.replace('android:exported="true"', 'android:exported="false"')), services]);
  mustFail('manifest: no longer toggleable', [withTileService(manifest, (t) => t.replace(/\s*<meta-data\b[^>]*TOGGLEABLE_TILE[^>]*\/>/, '')), services]);
  mustFail('manifest: unclosed service', [manifest + '<service android:name=".Broken">', services]);
  mustFail('manifest: tile service commented out', [withTileService(manifest, (t) => `<!--${t}-->`), services]);

  // Valid manifests the old regex parse wrongly rejected, plus a comment that only a real
  // parser can tell from a close tag.
  mustPass('manifest: single-quoted attributes', [withTileService(manifest, (t) => t.replace(/"/g, "'")), services]);
  mustPass('manifest: a second intent-filter and action', [withTileService(manifest, (t) => t.replace('</service>', '<intent-filter>\n                <action android:name="android.service.quicksettings.action.QS_TILE_PREFERENCES" />\n            </intent-filter>\n        </service>')), services]);
  mustPass('manifest: a comment containing </service>', [withTileService(manifest, (t) => t.replace('>', '>\n            <!-- </service> -->')), services]);

  mustFail('Services.kt: class renamed', [manifest, services.replace('class PowerTile : TileService()', 'class PowerTileOld : TileService()')]);
  mustFail('Services.kt: onClick removed', [manifest, withPowerTile(services, (b) => b.replace('override fun onClick() {', 'fun tap() {'))]);
  mustFail('Services.kt: Off no longer runs Exit', [manifest, withPowerTile(services, (b) => b.replace('exitTwinDesk(this, core)', 'core.disconnect()'))]);
  mustFail('Services.kt: On no longer starts TwinService', [manifest, withPowerTile(services, (b) => b.replace('startForegroundService(Intent(this, TwinService::class.java))', 'startService(Intent(this, TwinService::class.java))'))]);
  mustFail('Services.kt: no app fallback', [manifest, withPowerTile(services, (b) => b.replaceAll('startActivityAndCollapse', 'startActivity'))]);

  console.log('android-power-tile: ok');
}

module.exports = { check };
