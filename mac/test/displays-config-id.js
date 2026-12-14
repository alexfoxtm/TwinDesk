// TwinDesk — GPL-3.0, see LICENSE.
// Run with: node --test mac/test/displays-config-id.js
// An added virtual display's settings object gets one config id while it lives, and a resize names
// the id its row was drawn with: a stale id (that slot now holds another screen) resizes nothing.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const Module = require('module');

const screen = new EventEmitter();
let all = [];
screen.getAllDisplays = () => all;
screen.getPrimaryDisplay = () => all[0] || { id: -1 };

const ipcMain = Object.assign(new EventEmitter(), { handle() {} });
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  const parent = rest[0];
  if (request === 'electron') {
    return { screen, ipcMain, shell: {}, app: { getName: () => 'TwinDesk' }, dialog: {}, clipboard: {},
      Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
      systemPreferences: { getMediaAccessStatus: () => 'granted' },
      desktopCapturer: { getSources: async () => [] }, BrowserWindow: class {}, webContents: {},
      session: { defaultSession: {} } };
  }
  // The mesh's settings store touches the real userData; these tests never save.
  if (request === './store' && parent && parent.filename.endsWith('/mesh/ipc.js')) return { saveSettings() {} };
  return originalLoad.apply(this, arguments);
};
const { Displays } = require('../displays');
const { setupIpc } = require('../mesh/ipc');
Module._load = originalLoad;

const baseDisplay = () => ({ id: 1, label: 'Display', size: { width: 1512, height: 982 },
  bounds: { x: 0, y: 0, width: 1512, height: 982 }, scaleFactor: 2 });

function setup(virtuals) {
  all = [baseDisplay()];
  const settings = {
    sharing: { on: false, displayId: null },
    virtual: { enabled: false, width: 1920, height: 1080, hiDPI: false },
    virtuals,
  };
  const helper = new EventEmitter();
  helper.proc = {};
  helper.request = async () => ({});
  const displays = new Displays(helper, () => settings, { mesh: true });
  const actions = setupIpc({
    settings, displays, pushState() {},
    stream: { removeExtra() {} }, state: { connect: {} }, server: {},
    pcView: { applySettings() {} }, hub: null, getControlWindow: () => null,
  });
  return { displays, settings, actions };
}

function cleanup(displays) {
  clearTimeout(displays.changeTimer);
  clearTimeout(displays.sourceProbeTimer);
  clearTimeout(displays.fallbackStableTimer);
  screen.removeAllListeners();
}

test('a virtual display keeps one config id while its settings object does', () => {
  const v = { slot: 1, name: 'TwinDesk 2', width: 1920, height: 1080, hiDPI: false };
  const { displays } = setup([v]);
  try {
    const first = displays.extrasView();
    assert.equal(first.length, 1);
    assert.ok(Number.isSafeInteger(first[0].configId) && first[0].configId > 0);
    assert.equal(displays.extraConfig(1, first[0].configId), v);
    assert.equal(displays.extrasView()[0].configId, first[0].configId, 'the same config keeps its id');
    assert.ok(!displays.extraConfig(2, first[0].configId), 'another slot');
    assert.ok(!displays.extraConfig(1, first[0].configId + 1), 'an id never registered');
    assert.ok(!displays.extraConfig(1, '1'), 'not an integer');
    assert.ok(!displays.extraConfig(1, undefined));
  } finally { cleanup(displays); }
});

test('resizeVirtual acts on the config the row was drawn with, and a stale id resizes nothing', async () => {
  const v = { slot: 1, name: 'TwinDesk 2', width: 1920, height: 1080, hiDPI: false };
  const { displays, settings, actions } = setup([v]);
  try {
    const id = displays.extrasView()[0].configId;
    actions.resizeVirtual({ slot: 1, configId: id, width: 1280, height: 720, hiDPI: true });
    assert.deepEqual(settings.virtuals, [{ ...v, width: 1280, height: 720, hiDPI: true }]);
    await displays.applying;
    // The resized entry is a new object, so the old row's id no longer names it.
    assert.ok(!displays.extraConfig(1, id), 'the old id no longer names a config');
    const fresh = displays.extrasView()[0].configId;
    assert.notEqual(fresh, id);
    actions.resizeVirtual({ slot: 1, configId: id, width: 1024, height: 768, hiDPI: false });
    assert.equal(settings.virtuals[0].width, 1280, 'a stale row cannot resize the screen that took its place');
    // An out-of-range size from the fresh row is refused too.
    actions.resizeVirtual({ slot: 1, configId: fresh, width: 100, height: 768, hiDPI: false });
    assert.equal(settings.virtuals[0].width, 1280);
    actions.resizeVirtual({ slot: 1, configId: fresh, width: 1024, height: 768, hiDPI: false });
    assert.equal(settings.virtuals[0].width, 1024);
    await displays.applying;
  } finally { cleanup(displays); }
});
