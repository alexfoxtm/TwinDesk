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

function androidAttr(tag, name) {
  const match = new RegExp(`\\bandroid:${name}\\s*=\\s*"([^"]*)"`).exec(tag);
  return match ? match[1] : undefined;
}

// Every <service> element as its opening tag and inner markup. A manifest cannot nest
// <service> elements, so the next close tag ends the block.
function serviceBlocks(source) {
  const blocks = [];
  const open = /<service\b[^>]*?(\/?)>/g;
  let match;
  while ((match = open.exec(source))) {
    if (match[1] === '/') {
      blocks.push({ head: match[0], body: '', start: match.index, bodyStart: open.lastIndex });
      continue;
    }
    const end = source.indexOf('</service>', open.lastIndex);
    if (end === -1) throw new Error(`unclosed <service> at line ${lineAt(source, match.index)}`);
    blocks.push({ head: match[0], body: source.slice(open.lastIndex, end), start: match.index, bodyStart: open.lastIndex });
    open.lastIndex = end + '</service>'.length;
  }
  return blocks;
}

function tags(source, name) {
  const found = [];
  const re = new RegExp(`<${name}\\b[^>]*>`, 'g');
  let match;
  while ((match = re.exec(source))) found.push(match[0]);
  return found;
}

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
  let blocks;
  try {
    blocks = serviceBlocks(manifest);
  } catch (err) {
    problems.push(problem(MANIFEST, null, err.message));
    return problems;
  }
  const declared = blocks.filter((block) => resolveComponent(pkg, androidAttr(block.head, 'name') || '') === component);
  if (declared.length !== 1) {
    problems.push(problem(MANIFEST, null, declared.length
      ? `${declared.length} services declare ${component}`
      : `no <service> declares ${component} (${COMPONENT} in package ${pkg})`));
  }
  for (const block of declared) {
    const line = lineAt(manifest, block.start);
    if (androidAttr(block.head, 'exported') !== 'true') problems.push(problem(MANIFEST, line, 'tile service must be exported for the system to bind it'));
    if (androidAttr(block.head, 'permission') !== TILE_PERMISSION) problems.push(problem(MANIFEST, line, `tile service permission must be ${TILE_PERMISSION}`));
    const actions = tags(block.body, 'action').map((tag) => androidAttr(tag, 'name'));
    if (actions.length !== 1 || actions[0] !== TILE_ACTION) problems.push(problem(MANIFEST, line, `tile intent-filter must be exactly [${TILE_ACTION}], not ${JSON.stringify(actions)}`));
    const toggle = tags(block.body, 'meta-data').find((tag) => androidAttr(tag, 'name') === TOGGLEABLE);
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

  function withTileService(source, change) {
    const block = serviceBlocks(source).find((b) => androidAttr(b.head, 'name') === COMPONENT);
    assert.ok(block, 'fixture: PowerTile service not found');
    const end = block.bodyStart + block.body.length + '</service>'.length;
    const text = source.slice(block.start, end);
    const changed = change(text);
    assert.notStrictEqual(changed, text, 'fixture did not change the tile service');
    return source.slice(0, block.start) + changed + source.slice(end);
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

  mustFail('Services.kt: class renamed', [manifest, services.replace('class PowerTile : TileService()', 'class PowerTileOld : TileService()')]);
  mustFail('Services.kt: onClick removed', [manifest, withPowerTile(services, (b) => b.replace('override fun onClick() {', 'fun tap() {'))]);
  mustFail('Services.kt: Off no longer runs Exit', [manifest, withPowerTile(services, (b) => b.replace('exitTwinDesk(this, core)', 'core.disconnect()'))]);
  mustFail('Services.kt: On no longer starts TwinService', [manifest, withPowerTile(services, (b) => b.replace('startForegroundService(Intent(this, TwinService::class.java))', 'startService(Intent(this, TwinService::class.java))'))]);
  mustFail('Services.kt: no app fallback', [manifest, withPowerTile(services, (b) => b.replaceAll('startActivityAndCollapse', 'startActivity'))]);

  console.log('android-power-tile: ok');
}

module.exports = { check };
