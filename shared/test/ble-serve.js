// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's BLE GATT server is the other half of the Bluetooth pipe that shared/blepipe.js's
// BlePhones drives: a computer whose Bluetooth cannot advertise connects to the phone, reads INFO
// (the phone's beacon), writes CTRL ({op: hello|open|close}) and pipes the session's bytes through
// UP and DOWN (the phone notifies {op: want|closed} on CTRL). iOS serves it in BleServe.swift,
// Android in BleServe.kt, and shared/protocol.js documents the same GATT service (P.BLE).
//
// Nothing here touches Bluetooth: the check reads those sources and holds each server to P.BLE,
// to the properties and op vocabulary the peer relies on, and to the other server. A change to
// one implementation alone fails, which is what the two files never had.
// Run with: node shared/test/ble-serve.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const P = require('../protocol.js');

const ROOT = path.join(__dirname, '..', '..');

const FILES = {
  serve: 'ios/TwinDesk/Core/BleServe.swift',
  ble: 'ios/TwinDesk/Core/Ble.swift',
  proto: 'ios/TwinDesk/Core/Proto.swift',
  kserve: 'android/app/src/main/java/com/twindesk/android/BleServe.kt',
  kble: 'android/app/src/main/java/com/twindesk/android/Ble.kt',
  kproto: 'android/app/src/main/java/com/twindesk/android/Proto.kt',
  core: 'android/app/src/main/java/com/twindesk/android/Core.kt',
};

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function lineAt(source, index) {
  return source.slice(0, index).split('\n').length;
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

// The argument text of the call whose `(` is at `open`.
function parenArg(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '(') depth++;
    else if (source[i] === ')' && --depth === 0) return source.slice(open + 1, i);
  }
  return '';
}

// CBUUID(string: "...") constants, and Kotlin's UUID.fromString("...").
function swiftUUIDs(source) {
  const out = {};
  for (const m of source.matchAll(/static let (\w+) = CBUUID\(string: "([^"]+)"\)/g)) out[m[1]] = m[2].toLowerCase();
  return out;
}
function kotlinUUIDs(source) {
  const out = {};
  for (const m of source.matchAll(/val (\w+): UUID = UUID\.fromString\("([^"]+)"\)/g)) out[m[1]] = m[2].toLowerCase();
  return out;
}

// The characteristics actually added to the served GATT service: uuid name -> property set.
function swiftServed(serve) {
  const byVar = {};
  for (const m of serve.matchAll(/let (\w+) = CBMutableCharacteristic\(type: Ble\.(\w+), properties: \[([^\]]*)\]/g)) {
    byVar[m[1]] = { uuid: m[2].replace(/Id$/, '').toUpperCase(), props: new Set(m[3].split(',').map((s) => s.trim().replace(/^\./, '')).filter(Boolean)) };
  }
  const served = {};
  const list = /s\.characteristics = \[([^\]]*)\]/.exec(serve);
  if (list) {
    for (const name of list[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const c = byVar[name];
      if (c) served[c.uuid] = c.props;
    }
  }
  return served;
}
function kotlinProps(text) {
  const names = {
    PROPERTY_READ: 'read',
    PROPERTY_WRITE: 'write',
    PROPERTY_WRITE_NO_RESPONSE: 'writeWithoutResponse',
    PROPERTY_NOTIFY: 'notify',
  };
  return new Set([...text.matchAll(/PROPERTY_(\w+)/g)].map((m) => names[`PROPERTY_${m[1]}`]).filter(Boolean));
}
function kotlinServed(serve) {
  const byVar = {};
  for (const m of serve.matchAll(/val (\w+) = BluetoothGattCharacteristic\(Ble\.(\w+), ([^,]+),/g)) {
    byVar[m[1]] = { uuid: m[2], props: kotlinProps(m[3]) };
  }
  const served = {};
  for (const m of serve.matchAll(/svc\.addCharacteristic\(/g)) {
    const arg = parenArg(serve, m.index + m[0].length - 1);
    const inline = /^BluetoothGattCharacteristic\(Ble\.(\w+), ([^,]+),/.exec(arg);
    if (inline) {
      served[inline[1]] = kotlinProps(inline[2]);
      continue;
    }
    const v = byVar[arg.trim()];
    if (v) served[v.uuid] = v.props;
  }
  return served;
}

// What the peer (BlePhones, the Mac helper) needs from each characteristic.
const GATT = {
  INFO: ['read'],
  CTRL: ['notify', 'write'],
  UP: ['write', 'writeWithoutResponse'],
  DOWN: ['notify'],
};
// The CTRL vocabulary both ends speak: the computer writes these, the phone notifies those.
const HANDLED = ['close', 'hello', 'open'];
const SENT = ['closed', 'want'];

const same = (a, b) => [...a].sort().join(',') === [...b].sort().join(',');

function check(src) {
  const problems = [];
  const bad = (file, message, index) => {
    const at = index === undefined ? '' : `:${lineAt(src[file], index)}`;
    problems.push(`${FILES[file]}${at} ${message}`);
  };
  const want = (file, re, message) => {
    const m = re.exec(src[file]);
    if (!m) bad(file, message);
    return m;
  };

  // ---- GATT identity: the same service and characteristics P.BLE documents ----
  const sBle = swiftUUIDs(src.ble);
  const sServe = swiftUUIDs(src.serve);
  const kBle = kotlinUUIDs(src.kble);
  const kServe = kotlinUUIDs(src.kserve);
  for (const [p, s, k] of [['INFO', 'infoId', 'INFO'], ['CTRL', 'ctrlId', 'CTRL'], ['UP', 'upId', 'UP'], ['DOWN', 'downId', 'DOWN']]) {
    if (sBle[s] !== P.BLE[p]) bad('ble', `Ble.${s} is ${sBle[s]}, not P.BLE.${p} (${P.BLE[p]})`);
    if (kBle[k] !== P.BLE[p]) bad('kble', `Ble.${k} is ${kBle[k]}, not P.BLE.${p} (${P.BLE[p]})`);
  }
  if (sServe.phoneService !== P.BLE.PHONE_SERVICE) {
    bad('serve', `BleServe.phoneService is ${sServe.phoneService}, not P.BLE.PHONE_SERVICE (${P.BLE.PHONE_SERVICE})`);
  }
  if (kServe.PHONE_SERVICE !== P.BLE.PHONE_SERVICE) {
    bad('kserve', `PHONE_SERVICE is ${kServe.PHONE_SERVICE}, not P.BLE.PHONE_SERVICE (${P.BLE.PHONE_SERVICE})`);
  }

  // ---- served shape: both advertise the phone service and add the four characteristics ----
  want('serve', /CBAdvertisementDataServiceUUIDsKey: \[Self\.phoneService\]/, 'the advertisement does not carry the phone service');
  want('serve', /CBMutableService\(type: Self\.phoneService, primary: true\)/, 'the GATT service is not the advertised phone service');
  want('kserve', /addServiceUuid\(ParcelUuid\(PHONE_SERVICE\)\)/, 'the advertisement does not carry the phone service');
  want('kserve', /BluetoothGattService\(PHONE_SERVICE, BluetoothGattService\.SERVICE_TYPE_PRIMARY\)/, 'the GATT service is not the advertised phone service');

  const sServed = swiftServed(src.serve);
  const kServed = kotlinServed(src.kserve);
  for (const [platform, served, file] of [['iOS', sServed, 'serve'], ['Android', kServed, 'kserve']]) {
    for (const name of Object.keys(GATT)) {
      if (!served[name]) bad(file, `${platform} does not serve the ${name} characteristic`);
      else if (!same(served[name], GATT[name])) {
        bad(file, `${platform} ${name} properties are [${[...served[name]].sort()}], not [${GATT[name].sort()}]`);
      }
    }
  }

  // ---- CTRL frame vocabulary: hello/open/close in, want/closed out ----
  const sCtrlAt = src.serve.indexOf('private func onCtrl');
  const sCtrl = sCtrlAt < 0 ? null : braceBlock(src.serve, src.serve.indexOf('{', sCtrlAt));
  if (sCtrl === null) bad('serve', 'no onCtrl body');
  else {
    const handled = new Set([...sCtrl.matchAll(/case "(\w+)":/g)].map((m) => m[1]));
    if (!same(handled, HANDLED)) bad('serve', `onCtrl handles [${[...handled].sort()}], not [${HANDLED}]`);
  }
  const kCtrlAt = src.kserve.indexOf('fun onCtrl(');
  const kCtrl = kCtrlAt < 0 ? null : braceBlock(src.kserve, src.kserve.indexOf('{', kCtrlAt));
  if (kCtrl === null) bad('kserve', 'no onCtrl body');
  else {
    const handled = new Set([...kCtrl.matchAll(/"(\w+)" ->/g)].map((m) => m[1]));
    if (!same(handled, HANDLED)) bad('kserve', `onCtrl handles [${[...handled].sort()}], not [${HANDLED}]`);
  }
  const sSent = new Set([...src.serve.matchAll(/\["op": "(\w+)"\]/g)].map((m) => m[1]));
  if (!same(sSent, SENT)) bad('serve', `CTRL notifications are [${[...sSent].sort()}], not [${SENT}]`);
  const kSent = new Set([...src.kserve.matchAll(/put\("op", "(\w+)"\)/g)].map((m) => m[1]));
  if (!same(kSent, SENT)) bad('kserve', `CTRL notifications are [${[...kSent].sort()}], not [${SENT}]`);

  // The computer's hello: id and name cut at the same caps, an empty name named "Computer".
  const sId = want('serve', /o\.str\("id", max: (\d+)\)/, 'the hello id has no cap');
  const sName = want('serve', /o\.str\("name", max: (\d+)\)/, 'the hello name has no cap');
  const kId = want('kserve', /id\.take\((\d+)\)/, 'the hello id has no cap');
  const kName = want('kserve', /optString\("name"\)\.take\((\d+)\)/, 'the hello name has no cap');
  if (sId && sId[1] !== '64') bad('serve', `the hello id cap is ${sId[1]}, not 64`);
  if (kId && kId[1] !== '64') bad('kserve', `the hello id cap is ${kId[1]}, not 64`);
  if (sName && sName[1] !== '100') bad('serve', `the hello name cap is ${sName[1]}, not 100`);
  if (kName && kName[1] !== '100') bad('kserve', `the hello name cap is ${kName[1]}, not 100`);
  want('serve', /p\.name = "Computer"/, 'an empty hello name is not "Computer"');
  want('kserve', /ifEmpty \{ "Computer" \}/, 'an empty hello name is not "Computer"');

  // ---- frame format: INFO and CTRL are JSON, UP and DOWN are the session's raw bytes ----
  want('serve', /JSONSerialization\.data\(withJSONObject: hello\(\)\)/, 'INFO is not the hello JSON');
  want('kserve', /hello\(\)\.toString\(\)\.toByteArray\(\)/, 'INFO is not the hello JSON');
  want('serve', /JSONSerialization\.jsonObject\(with: v\)/, 'CTRL writes are not parsed as JSON');
  want('kserve', /JSONObject\(String\(v\)\)/, 'CTRL writes are not parsed as JSON');
  want('serve', /JSONSerialization\.data\(withJSONObject: o\)/, 'CTRL notifications are not JSON');
  want('kserve', /o\.toString\(\)\.toByteArray\(\)/, 'CTRL notifications are not JSON');

  // INFO (the phone's beacon): the keys BlePhones reads, with the os of this platform.
  const sHello = want('ble', /hello: \{ \[unowned self\] in \[([^\]]*)\] \}/, 'no hello beacon for INFO');
  const kHello = want('core', /serve = BleServe\(ctx, \{ ([^}]*) \}/, 'no hello beacon for INFO');
  const sKeys = sHello ? new Set([...sHello[1].matchAll(/"(\w+)":/g)].map((m) => m[1])) : new Set();
  const kKeys = kHello ? new Set([...kHello[1].matchAll(/put\("(\w+)"/g)].map((m) => m[1])) : new Set();
  for (const [platform, keys, file] of [['iOS', sKeys, 'ble'], ['Android', kKeys, 'core']]) {
    if (!same(keys, ['id', 'name', 'os'])) bad(file, `${platform} INFO carries [${[...keys].sort()}], not id/name/os`);
  }
  const sOs = /static let os = "(\w+)"/.exec(src.proto);
  const kOs = /const val OS = "(\w+)"/.exec(src.kproto);
  if (!sOs || sOs[1] !== P.OS.IOS) bad('proto', `Proto.os is ${sOs ? sOs[1] : 'missing'}, not ${P.OS.IOS}`);
  if (!kOs || kOs[1] !== P.OS.ANDROID) bad('kproto', `Proto.OS is ${kOs ? kOs[1] : 'missing'}, not ${P.OS.ANDROID}`);

  // ---- pipe framing: MTU-sized chunks, 64 queued, 1 MiB pending before the socket ----
  const sChunk = want('serve', /Swift\.max\((\d+), Swift\.min\((\d+), p\.central\.maximumUpdateValueLength\)\)/, 'no MTU chunk clamp');
  const kChunk = want('kserve', /\(mtu - 3\)\.coerceIn\((\d+), (\d+)\)/, 'no MTU chunk clamp');
  if (sChunk && (sChunk[1] !== '20' || sChunk[2] !== '512')) bad('serve', `the chunk clamp is ${sChunk[1]}..${sChunk[2]}, not 20..512`);
  if (kChunk && (kChunk[1] !== '20' || kChunk[2] !== '512')) bad('kserve', `the chunk clamp is ${kChunk[1]}..${kChunk[2]}, not 20..512`);
  const sQueue = want('serve', /notes\.count > (\d+)/, 'no notification queue cap');
  const kQueue = want('kserve', /notes\.size > (\d+)/, 'no notification queue cap');
  if (sQueue && sQueue[1] !== '64') bad('serve', `the notification queue cap is ${sQueue[1]}, not 64`);
  if (kQueue && kQueue[1] !== '64') bad('kserve', `the notification queue cap is ${kQueue[1]}, not 64`);
  const sPending = want('serve', /p\.pending\.count < 1 << (\d+)/, 'no cap on bytes held before the socket');
  const kPending = want('kserve', /pending\.size\(\) < 1 shl (\d+)/, 'no cap on bytes held before the socket');
  if (sPending && sPending[1] !== '20') bad('serve', `the pending cap is 1<<${sPending[1]}, not 1<<20`);
  if (kPending && kPending[1] !== '20') bad('kserve', `the pending cap is 1 shl ${kPending[1]}, not 1 shl 20`);

  return problems;
}

if (require.main === module) {
  const real = {};
  for (const key of Object.keys(FILES)) real[key] = read(FILES[key]);

  assert.deepStrictEqual(check(real), []);

  function variant(key, from, to) {
    const copy = { ...real };
    const changed = copy[key].replace(from, to);
    assert.notStrictEqual(changed, copy[key], `fixture did not change ${FILES[key]}: ${from}`);
    copy[key] = changed;
    return copy;
  }

  const mustFail = [
    ['iOS advertises another service', variant('serve', 'B7F30006-2C4E-4D1A-9A57-3E8C2F6D0A91', 'B7F30005-2C4E-4D1A-9A57-3E8C2F6D0A91')],
    ['Android advertises another service', variant('kserve', 'UUID.fromString("b7f30006', 'UUID.fromString("b7f30005')],
    ['iOS CTRL loses notify', variant('serve', 'properties: [.write, .notify]', 'properties: [.write]')],
    ['iOS UP loses writeWithoutResponse', variant('serve', '[.write, .writeWithoutResponse]', '[.write]')],
    ['iOS stops serving DOWN', variant('serve', 's.characteristics = [info, c, u, d]', 's.characteristics = [info, c, u]')],
    ['Android stops serving DOWN', variant('kserve', 'svc.addCharacteristic(d)', 'svc.addCharacteristic(c)')],
    ['iOS stops handling open', variant('serve', 'case "open":', 'case "opened":')],
    ['Android stops handling close', variant('kserve', '"close" -> closePipe(false)', '"closed" -> closePipe(false)')],
    ['iOS stops asking for a pipe', variant('serve', '["op": "want"]', '["op": "invite"]')],
    ['Android stops saying a pipe closed', variant('kserve', 'ctrlNote(JSONObject().put("op", "closed"))', 'ctrlNote(JSONObject().put("op", "close"))')],
    ['iOS caps the hello id at 32', variant('serve', 'o.str("id", max: 64)', 'o.str("id", max: 32)')],
    ['Android caps the hello name at 32', variant('kserve', 'optString("name").take(100)', 'optString("name").take(32)')],
    ['iOS chunks at 1024', variant('serve', 'Swift.min(512,', 'Swift.min(1024,')],
    ['Android chunks at 1024', variant('kserve', 'coerceIn(20, 512)', 'coerceIn(20, 1024)')],
    ['iOS queues past 64', variant('serve', 'notes.count > 64', 'notes.count > 128')],
    ['Android queues past 64', variant('kserve', 'notes.size > 64', 'notes.size > 128')],
    ['iOS holds more than 1 MiB before the socket', variant('serve', 'p.pending.count < 1 << 20', 'p.pending.count < 1 << 21')],
    ['Android holds more than 1 MiB before the socket', variant('kserve', 'pending.size() < 1 shl 20', 'pending.size() < 1 shl 21')],
    ['iOS INFO drops os', variant('ble', ', "os": Proto.os', '')],
    ['Android INFO drops os', variant('core', 'store.deviceName).put("os", Proto.OS) }, ::changed', 'store.deviceName) }, ::changed')],
    ['iOS says it is a Mac', variant('proto', 'static let os = "ios"', 'static let os = "mac"')],
    ['Android says it is Windows', variant('kproto', 'const val OS = "android"', 'const val OS = "win"')],
  ];
  for (const [label, sources] of mustFail) {
    assert.ok(check(sources).length > 0, `mutant not caught: ${label}`);
  }

  // The check compares sets, not text: a reordered property list is still the same contract.
  assert.deepStrictEqual(check(variant('serve', 'properties: [.write, .notify]', 'properties: [.notify, .write]')), []);
  assert.deepStrictEqual(check(variant('kserve', 'PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_NOTIFY',
    'PROPERTY_NOTIFY or BluetoothGattCharacteristic.PROPERTY_WRITE')), []);

  console.log(`ble-serve: ok (${mustFail.length} mutants caught, 2 reordered controls pass)`);
}

module.exports = { check };
