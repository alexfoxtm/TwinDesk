// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows and Linux Direct notification clicks emit onClick with the posting
// package: the windows/notifs.js n.on('click') line and both linux/notifs.js
// lines (the notify-send onClick and the fallback n.on('click')) run as
// written against real Notifs classes. Commenting any one out, or putting
// false && in front of it, leaves that click unwired and fails. Run with:
// node --test shared/test/notif-emit-desk.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const WIN_FILE = path.join(__dirname, '..', '..', 'windows', 'notifs.js');
const LIN_FILE = path.join(__dirname, '..', '..', 'linux', 'notifs.js');

// The emit lines, pinned as production code: the whole line, not a copy.
// Two compile probes pin where each line sits: the file compiles as it stands,
// and the same file with that line replaced by "@@" does not (no block comment
// or string around it). A line commented out with // or switched off with
// `false &&` still matches its substring, so the behaviour tests below are what
// fail then: no click handler is wired and onClick is never called.
function checkProductionLine(file, substr, mustContain) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const hits = lines.flatMap((l, i) => (l.includes(substr) ? [i] : []));
  assert.equal(hits.length, 1, `exactly one line of ${path.basename(path.dirname(file))}/notifs.js contains ${substr}`);
  const at = hits[0];
  for (const s of mustContain) {
    assert.ok(lines[at].includes(s), `the ${substr} line passes ${s} as written`);
  }
  const compiles = (text) => {
    const probe = lines.slice();
    probe[at] = text;
    try {
      new vm.Script(Module.wrap(probe.join('\n')), { filename: file });
      return true;
    } catch (e) {
      if (e instanceof SyntaxError) return false;
      throw e;
    }
  };
  assert.ok(compiles(lines[at]), `${file} compiles as it stands`);
  assert.ok(!compiles('@@'), 'the emit line is read as code: no block comment or string around it');
  return lines[at];
}

// Fake system notifications: capture each one and its handlers.
const shown = [];
class FakeNotification extends EventEmitter {
  static isSupported() { return true; }
  constructor(opts) {
    super();
    this.opts = opts;
    shown.push(this);
  }
  show() { this.shown = true; }
  close() { this.emit('close'); }
}

const electronStub = {
  Notification: FakeNotification,
  nativeImage: { createFromDataURL: () => ({ isEmpty: () => true }) },
  clipboard: { writeText() {} },
};

// Linux notify-send stub: captures the production onClick and returns a fake
// handle (system path) or null (fallback path), per test.
const linuxCaptured = [];
let linuxNext = 'sys';
const linuxnotifyStub = {
  show(opts) {
    linuxCaptured.push(opts);
    if (linuxNext === 'sys') {
      const h = { close() {} };
      return h;
    }
    return null;
  },
  supported: () => true,
};

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return electronStub;
  if (id === '../shared/linuxnotify.js' || (typeof id === 'string' && id.endsWith('linuxnotify.js'))) return linuxnotifyStub;
  return load.call(this, id, ...args);
};
test.after(() => { Module._load = load; });

// The 60 s liveness timer must not hold the test process open.
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn, ms, ...rest) => ({ unref() {}, ref() { return this; } });
test.after(() => { global.setTimeout = realSetTimeout; });

const WinNotifs = require('../../windows/notifs.js');
const LinNotifs = require('../../linux/notifs.js');

function makeLink() {
  const link = new EventEmitter();
  link.status = { state: 'connected' };
  link.current = undefined;
  link.send = () => true;
  link.outbound = () => null;
  return link;
}

function makeHelper() {
  const h = new EventEmitter();
  h.running = false;
  return h;
}

function makeSettings() {
  return { notifs: { receive: true, send: false, muted: [], style: 'system', otpCopy: false, phoneApps: {}, quiet: { on: false }, look: 'card', hideText: false } };
}

function makeWinNotifs() {
  shown.length = 0;
  const link = makeLink();
  const helper = makeHelper();
  const clicks = [];
  const n = new WinNotifs({
    link, helper, settings: makeSettings(), save: () => {}, selfIds: [],
    peerName: () => 'Pixel', onChange: () => {}, onClick: (m) => clicks.push(m),
  });
  return { n, clicks };
}

function makeLinNotifs(mode) {
  shown.length = 0;
  linuxCaptured.length = 0;
  linuxNext = mode;
  const link = makeLink();
  const helper = makeHelper();
  const clicks = [];
  const n = new LinNotifs({
    link, helper, settings: makeSettings(), save: () => {}, selfIds: [],
    peerName: () => 'Pixel', onChange: () => {}, onClick: (m) => clicks.push(m),
  });
  return { n, clicks };
}

const post = (n, id, app, appName) => {
  n._show({ id, app, appName, title: `Title ${id}`, body: 'Fixture message body', at: Date.now() });
};

test('windows emit line is production code', () => {
  checkProductionLine(WIN_FILE, "n.on('click'", ['this.onClick', 'app:', 'appName']);
});

test('linux emit lines are production code', () => {
  checkProductionLine(LIN_FILE, 'onClick: () => this.onClick', ['app:', 'appName']);
  checkProductionLine(LIN_FILE, "n.on('click'", ['this.onClick', 'app:', 'appName']);
});

test('windows click passes that notification\u2019s app package and name', () => {
  const f = makeWinNotifs();
  post(f.n, 'n-calls', 'com.example.calls', 'Example Calls');
  post(f.n, 'n-mail', 'com.example.mail', 'Example Mail');
  assert.equal(shown.length, 2, 'both apps show their own notification');
  for (const n of shown) {
    assert.equal(n.listeners('click').length, 1, 'each system notification has one click handler');
  }
  shown[0].listeners('click')[0]();
  shown[1].listeners('click')[0]();
  assert.deepStrictEqual(f.clicks, [
    { app: 'com.example.calls', appName: 'Example Calls' },
    { app: 'com.example.mail', appName: 'Example Mail' },
  ], 'every click names the app that posted it');
});

test('Windows one-time-code toast launches the posting app by protocol', () => {
  const { n } = makeWinNotifs();
  const apps = ['com.example.calls', 'com.example.mail'];
  for (const app of apps) {
    n.link.emit('notif', {
      id: app, app, appName: 'Example', title: 'Verification', body: 'Your code is 482913',
    });
  }

  assert.equal(shown.length, apps.length);
  for (const [index, app] of apps.entries()) {
    const notification = shown[index];
    assert.equal(notification.shown, true);
    const toast = /^<toast\b[^>]*>/.exec(notification.opts.toastXml)?.[0];
    assert.ok(toast, 'a one-time code shows a custom Windows toast');
    assert.match(toast, /\sactivationType="protocol"/);
    const launchAttr = /\slaunch="([^"]+)"/.exec(toast);
    assert.ok(launchAttr, 'the toast itself has a launch URL');
    const launch = new URL(launchAttr[1].replaceAll('&amp;', '&'));
    assert.equal(launch.protocol, 'twindesk:');
    assert.equal(launch.pathname, 'open');
    assert.deepEqual(launch.searchParams.getAll('app'), [app], 'the launch URL names the posting package');
  }
});

test('linux notify-send click passes that notification\u2019s app package and name', () => {
  const f = makeLinNotifs('sys');
  post(f.n, 'n-calls', 'com.example.calls', 'Example Calls');
  post(f.n, 'n-mail', 'com.example.mail', 'Example Mail');
  assert.equal(linuxCaptured.length, 2, 'both apps go through notify-send');
  for (const opts of linuxCaptured) {
    assert.equal(typeof opts.onClick, 'function', 'the notify-send call carries onClick as written');
  }
  linuxCaptured[0].onClick();
  linuxCaptured[1].onClick();
  assert.deepStrictEqual(f.clicks, [
    { app: 'com.example.calls', appName: 'Example Calls' },
    { app: 'com.example.mail', appName: 'Example Mail' },
  ], 'every notify-send click names the app that posted it');
});

test('linux fallback click passes that notification\u2019s app package and name', () => {
  const f = makeLinNotifs('null');
  post(f.n, 'n-calls', 'com.example.calls', 'Example Calls');
  post(f.n, 'n-mail', 'com.example.mail', 'Example Mail');
  assert.equal(shown.length, 2, 'both apps show their own fallback notification');
  for (const n of shown) {
    assert.equal(n.listeners('click').length, 1, 'each fallback notification has one click handler');
  }
  shown[0].listeners('click')[0]();
  shown[1].listeners('click')[0]();
  assert.deepStrictEqual(f.clicks, [
    { app: 'com.example.calls', appName: 'Example Calls' },
    { app: 'com.example.mail', appName: 'Example Mail' },
  ], 'every fallback click names the app that posted it');
});
