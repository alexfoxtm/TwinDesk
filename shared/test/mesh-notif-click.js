// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows and Linux Multi-device: a clicked phone notification opens that phone's app, in the
// stack of the phone that posted it. The assignment in each mesh main.js runs as written, so a
// commented-out line or a `false &&` in front of it fails. A known origin opens the posting
// phone, not the selected one. A missing or empty origin opens the active phone, because the
// real unit() returns it for no id (a Windows twindesk:open link with no `from` does that). An
// unknown nonempty origin, a unit with no link, and a notification with no app open nothing.
// Run with: node shared/test/mesh-notif-click.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { EventEmitter } = require('events');
const P = require('../protocol.js');

const ROOT = path.join(__dirname, '../..');

// Electron stand-in: windows/phoneview.js and linux/phoneview.js need it at require time.
const app = Object.assign(new EventEmitter(), { getLocale: () => 'en', getPath: () => '/tmp', on() {} });
const electron = {
  app,
  BrowserWindow: class extends EventEmitter {
    constructor() { super(); this.webContents = Object.assign(new EventEmitter(), { send() {}, setWindowOpenHandler() {} }); }
    loadFile() {} isDestroyed() { return false; } isMinimized() { return false; } on() {}
  },
  ipcMain: new EventEmitter(),
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 900 }, workArea: { x: 0, y: 0, width: 1280, height: 900 }, scaleFactor: 1 }) },
  shell: {}, nativeImage: {}, clipboard: {}, nativeTheme: {}, globalShortcut: {},
};
const load = Module._load;
Module._load = function (id, ...rest) { return id === 'electron' ? electron : load.call(this, id, ...rest); };
const WindowsViews = require('../../windows/phoneview.js').PhoneViews;
const LinuxViews = require('../../linux/phoneview.js').PhoneViews;
Module._load = load;

// openNotified's unlock timer must not hold the process open or fire later.
const realSetTimeout = global.setTimeout;
global.setTimeout = () => ({ unref() {}, ref() { return this; } });

// The assignment from a mesh main.js, every line of it: from `notifs.onClick =` to its closing `};`.
function clickBlock(file) {
  const source = fs.readFileSync(file, 'utf8');
  const lines = source.split('\n');
  const hits = lines.flatMap((line, i) => (line.includes('notifs.onClick =') ? [i] : []));
  assert.strictEqual(hits.length, 1, `${file}: exactly one line assigns notifs.onClick`);
  const at = hits[0];
  let depth = 0;
  let end = -1;
  for (let i = at; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
    }
    if (depth === 0) { end = i; break; }
  }
  assert.ok(end >= at, `${file}: the assignment closes`);
  const text = lines.slice(at, end + 1).join('\n');
  assert.match(text, /phone\.unit\(m\.originId\)/, `${file}: it looks up the phone that posted the notification`);
  assert.match(text, /openNotified\(m\.app, m\.appName\)/, `${file}: it opens that app on that phone`);
  // Compile probes, the way node wraps a module: the block is code, not a comment or string,
  // and it is whole statements of its own.
  const probe = (replacement) => {
    const copy = lines.slice();
    copy[at] = replacement;
    for (let i = at + 1; i <= end; i++) copy[i] = '';
    try {
      new vm.Script(Module.wrap(copy.join('\n')), { filename: file });
      return true;
    } catch (e) {
      if (e instanceof SyntaxError) return false;
      throw e;
    }
  };
  assert.ok(probe(text), `${file}: the assignment compiles as it stands`);
  assert.ok(!probe('@@'), `${file}: the assignment is read as code, not a comment or string`);
  assert.ok(probe('const notifClickProbe = 0;'), `${file}: the assignment is whole statements`);
  return text;
}

// Run the production assignment against a fake phone set and click message.
function click(file, phone, m) {
  const notifs = {};
  new Function('phone', 'notifs', clickBlock(file))(phone, notifs);
  assert.strictEqual(typeof notifs.onClick, 'function', `${file}: the assignment installs a click handler`);
  notifs.onClick(m);
}

// A phone set whose units record openNotified; only phone-1 and phone-2 are known.
// unit(id) follows the real contract (windows/mesh/phones.js, linux/mesh/phones.js): a missing
// id returns the active phone, so a handler that looks up a missing origin reaches the active one.
function recorder() {
  const calls = [];
  const units = new Map();
  const unit = (id) => {
    if (!units.has(id)) units.set(id, { link: { current: { deviceId: id } }, views: { openNotified: (pkg, name) => calls.push({ id, pkg, name }) } });
    return units.get(id);
  };
  const active = unit('phone-active');
  return { calls, phone: { active, unit: (id) => (id ? (id === 'phone-1' || id === 'phone-2' ? unit(id) : null) : active) } };
}

// The real PhoneViews.openNotified on a minimal `this`, so a click with no app is refused by
// production code rather than by a stand-in that agrees with the test.
function opener(ViewClass) {
  const sent = [];
  const opened = [];
  const self = Object.assign(Object.create(ViewClass.prototype), {
    notified: null,
    server: { current: { deviceId: 'phone-1', name: 'Pixel' }, sendToClient: (msg) => sent.push(msg) },
    bridge: { state: 'ready', serial: 'fixture-serial' },
    phone: { apps: [] },
    openApp: (pkg, name) => opened.push({ pkg, name }),
  });
  const unit = { link: { current: { deviceId: 'phone-1' } }, views: { openNotified: (pkg, name) => ViewClass.prototype.openNotified.call(self, pkg, name) } };
  return { self, sent, opened, phone: { unit: (id) => (id === 'phone-1' ? unit : null) } };
}

for (const [name, file, ViewClass] of [
  ['Windows', path.join(ROOT, 'windows/mesh/main.js'), WindowsViews],
  ['Linux', path.join(ROOT, 'linux/mesh/main.js'), LinuxViews],
]) {
  // A click opens the app on the phone that posted it, not on the active one.
  {
    const h = recorder();
    click(file, h.phone, { app: 'com.example.calls', appName: 'Example Calls', originId: 'phone-2' });
    assert.deepStrictEqual(h.calls, [{ id: 'phone-2', pkg: 'com.example.calls', name: 'Example Calls' }],
      `${name}: the click opens the app on the phone that posted it`);
  }
  // An unknown nonempty origin calls nothing.
  {
    const h = recorder();
    click(file, h.phone, { app: 'com.example.calls', appName: 'Example Calls', originId: 'phone-9' });
    assert.deepStrictEqual(h.calls, [], `${name}: a missing unit calls nothing`);
  }
  // A missing or empty origin opens the phone the real unit() returns for no id: the active one.
  for (const [label, originId] of [['no origin', undefined], ['an empty origin', '']]) {
    const h = recorder();
    click(file, h.phone, { app: 'com.example.calls', appName: 'Example Calls', originId });
    assert.deepStrictEqual(h.calls, [{ id: 'phone-active', pkg: 'com.example.calls', name: 'Example Calls' }],
      `${name}: ${label} opens the active phone`);
  }
  {
    const h = recorder();
    h.phone.unit('phone-1').link.current = null;
    click(file, h.phone, { app: 'com.example.calls', appName: 'Example Calls', originId: 'phone-1' });
    assert.deepStrictEqual(h.calls, [], `${name}: a unit with no link calls nothing`);
  }
  // A click with no app opens nothing: no wake, no app, nothing waiting.
  {
    const h = opener(ViewClass);
    click(file, h.phone, { appName: 'Unknown', originId: 'phone-1' });
    assert.deepStrictEqual(h.sent, [], `${name}: no app sends no wake`);
    assert.deepStrictEqual(h.opened, [], `${name}: no app opens nothing`);
    assert.strictEqual(h.self.notified, null, `${name}: no app waits for nothing`);
  }
  // The clicked notification's app opens once the phone answers unlocked.
  {
    const h = opener(ViewClass);
    click(file, h.phone, { app: 'com.example.calls', appName: 'Example Calls', originId: 'phone-1' });
    assert.strictEqual(h.sent.length, 1, `${name}: the phone is woken once`);
    assert.strictEqual(h.sent[0].t, P.T.PHONE_WAKE, `${name}: the wake uses phone.wake`);
    assert.deepStrictEqual(h.opened, [], `${name}: nothing opens before the phone answers`);
    ViewClass.prototype._awake.call(h.self, { unlocked: true });
    assert.deepStrictEqual(h.opened, [{ pkg: 'com.example.calls', name: 'Example Calls' }],
      `${name}: the unlocked answer opens the clicked app`);
  }
}

global.setTimeout = realSetTimeout;
console.log('mesh-notif-click: ok');
