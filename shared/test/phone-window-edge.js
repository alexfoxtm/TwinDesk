// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Exercise the helper's crossing configuration with synthetic window bounds and events.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

function fixture(platform, display, ozone = '') {
  class Window extends EventEmitter {
    webContents = new EventEmitter();
    focused = true;
    getBounds() { return this.bounds; }
    isFocused() { return this.focused; }
    isDestroyed() { return false; }
    isAlwaysOnTop() { return false; }
    loadFile() {}
  }
  const electron = {
    app: { on() {}, getLocale: () => 'en', commandLine: { getSwitchValue: () => ozone } },
    BrowserWindow: Window,
    ipcMain: new EventEmitter(),
    screen: { getDisplayMatching: () => ({ bounds: display }) },
  };
  const dir = path.resolve(__dirname, '../..', platform);
  const phoneViewPath = path.join(dir, 'phoneview.js');
  const load = Module._load;
  const bridge = Object.assign(new EventEmitter(), { _tellPhone() {}, _sound() {} });
  let phoneViews, Kvm;
  try {
    Module._load = function (id, ...args) {
      return id === 'electron' ? electron : load.call(this, id, ...args);
    };
    const { PhoneViews } = require(phoneViewPath);
    phoneViews = new PhoneViews({ bridge, server: new EventEmitter(), getSettings: () => ({ phone: {} }) });
    Kvm = require(path.join(dir, 'kvm.js'));
  } finally {
    delete require.cache[phoneViewPath];
    Module._load = load;
  }
  const view = phoneViews._open({ kind: 'screen', net: true, width: 300, height: 400 });
  let config;
  const kvm = Object.assign(Object.create(Kvm.prototype), {
    pcSide: 'left', mode: 'home', sentDragPolicy: false,
    settings: { kvm: { driveOther: true, mouse: true }, keys: {}, files: {} },
    link: { status: { state: 'connected' }, authed: true },
    map: { zones: () => null },
    helper: { send: (name, args) => { if (name === 'kvmConfig') config = args; } },
  });
  // Load just the phone-to-KVM wiring so the desktop and its services never start.
  const main = fs.readFileSync(path.join(dir, 'main.js'), 'utf8');
  const wiring = main.match(/^  (?:phoneViews\.on\('focus',|kvm\.blockEdge =).*$/gm);
  vm.runInNewContext(wiring.join('\n'), { phoneViews, kvm });
  return { view, kvm, config: () => config };
}

test('Linux and Windows reconfigure only the crossing side as a live focused window moves or resizes', () => {
  const display = { x: -1000, y: 200, width: 1000, height: 800 };
  for (const [platform, move] of [['linux', 'move'], ['windows', 'moved']]) {
    const { view, kvm, config } = fixture(platform, display);
    view.win.bounds = { x: -303, y: 350, width: 300, height: 400 };
    view.win.emit('focus');
    assert.equal(config().driveOther, true, `${platform}: a window without a picture does not hold`);
    view.size = { w: 300, h: 400 };
    view.session = { closed: false };
    kvm.applyConfig();
    assert.equal(config().side, 'right');
    assert.equal(config().driveOther, false, `${platform}: a three-pixel gap holds the right side`);

    view.win.bounds.x = -350;
    view.win.emit(move);
    assert.equal(config().driveOther, true, `${platform}: moving into the interior re-enables crossing`);
    view.win.bounds.width = 350;
    view.win.emit('resize');
    assert.equal(config().driveOther, false, `${platform}: growing onto the crossing side holds it`);
    view.win.bounds.width = 300;
    view.win.emit('resize');
    assert.equal(config().driveOther, true, `${platform}: shrinking away re-enables crossing`);
    view.win.bounds.x = -300;
    view.win.emit(move);
    assert.equal(config().driveOther, false, `${platform}: moving back to the crossing side holds it again`);
    view.win.bounds.x = display.x;
    view.win.emit(move);
    assert.equal(config().driveOther, true, `${platform}: the opposite edge leaves the right side open`);
    kvm.pcSide = 'right';
    kvm.applyConfig();
    assert.equal(config().side, 'left');
    assert.equal(config().driveOther, false, `${platform}: a layout change uses the current crossing side`);

    view.win.focused = false;
    view.win.emit('blur');
    assert.equal(config().driveOther, true, `${platform}: losing focus re-enables crossing`);
  }
});

test('native Wayland zero bounds allow crossing and XWayland can hold the real origin', (t) => {
  const old = process.env.XDG_SESSION_TYPE;
  t.after(() => { if (old === undefined) delete process.env.XDG_SESSION_TYPE; else process.env.XDG_SESSION_TYPE = old; });
  for (const [session, ozone, crosses] of [['wayland', '', true], ['wayland', 'x11', false], ['x11', 'wayland', true], ['x11', '', false]]) {
    process.env.XDG_SESSION_TYPE = session;
    const { view, kvm, config } = fixture('linux', { x: 0, y: 0, width: 1000, height: 800 }, ozone);
    kvm.pcSide = 'right';
    view.win.bounds = { x: 0, y: 0, width: 300, height: 400 };
    view.size = { w: 300, h: 400 };
    view.session = { closed: false };
    view.win.emit('focus');
    assert.equal(config().side, 'left');
    assert.equal(config().driveOther, crosses, `${session} with ozone ${ozone || 'auto'}`);
  }
});
