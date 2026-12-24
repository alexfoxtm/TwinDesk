// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fork links (alexfoxtm-twindesk://) are claimed and dispatched. Upstream macshare:// links are not.
// The handlers under test are the production functions in mac/main.js and mac/mesh/main.js.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');

const root = path.join(__dirname, '..', '..');
const FolderMenu = require(path.join(root, 'shared', 'foldermenu.js'));

function cut(source, begin, end) {
  const a = source.indexOf(begin);
  const b = source.indexOf(end, a + begin.length);
  assert.ok(a >= 0 && b > a, begin);
  return source.slice(a, b);
}

// Protocol registrations in a file, counted by name, so a call before the packaged guard, elsewhere in
// startup, or in a module startup loads (stubbed below) counts as well.
function registrations(source) {
  return source.split('setAsDefaultProtocolClient').length - 1;
}

function onlyForkScheme(source, label) {
  assert.equal(registrations(source), 1, `${label} registers one protocol`);
  assert.ok(source.includes("app.setAsDefaultProtocolClient('alexfoxtm-twindesk')"), `${label} registers the fork scheme`);
}

// Startup as written, from the packaged-only protocol registration up to the hotkey setup, comments
// included: a drain that is commented out or moved out of startup leaves the queued link unhandled.
function startup(source) {
  const reg = source.indexOf("app.setAsDefaultProtocolClient('alexfoxtm-twindesk')");
  assert.ok(reg >= 0, 'the fork scheme is registered at startup');
  const from = source.lastIndexOf('\n', source.lastIndexOf('if (app.isPackaged)', reg)) + 1;
  const to = source.indexOf("// The hotkey's double-tap", reg);
  assert.ok(from > 0 && to > reg, 'startup runs from the registration to the hotkey setup');
  return source.slice(from, to);
}

// Direct and Mesh both: phone/Dock dispatch, the scheme guard, and the cold linkQueue.
// Mesh also registers the Finder listener that shares a folder and asks who receives files.
function load(source, mesh) {
  const parts = [
    cut(source, 'let pendingPhoneApp = null;', 'let defaultIf'),
    cut(source, 'function handleSendLink(url)', '// The menu\'s Share Screen'),
    cut(source, 'function shareFolder(dir)', 'function loadHub()'),
  ];
  if (mesh) parts.push(cut(source, 'let folderQueue = [];', '// TwinDesk Web in Multi-device'));
  const drain = startup(source);
  assert.match(parts[0], /function handleLink\(url\)/);
  assert.match(parts[0], /e\.preventDefault\(\)/);
  assert.match(parts[2], /folders\.ask\(dir\)/);
  if (mesh) assert.match(parts[3], /send\('sendPick'/);
  else assert.match(parts[1], /function sendLinkFiles\(paths\)/);
  return { parts, drain };
}

function exercise(mesh) {
  const source = fs.readFileSync(path.join(__dirname, mesh ? '../mesh/main.js' : '../main.js'), 'utf8');
  const { parts, drain } = load(source, mesh);
  const seen = [];
  const hudNotes = [];
  let timer = null;
  const app = new EventEmitter();
  const registered = [];
  const installs = [];
  app.setAsDefaultProtocolClient = (scheme) => { registered.push(scheme); return true; };
  const peer = { current: { name: 'Peer' } };
  const svc = {
    pcApps: { openFromLink(id) { seen.push(['pc', id]); } },
    phone: {
      connected: true,
      connecting: false,
      bridge: { state: 'ready' },
      apps: [{ id: 'com.example.app', name: 'Example' }],
      nearby() { return []; },
    },
    phoneViews: { openApp(pkg, name) { seen.push(['phone', pkg, name]); } },
    net: { onBle: false },
  };
  const ctx = vm.createContext({
    app,
    FolderMenu,
    peer,
    svc,
    settings: { papps: { on: true } },
    hud: { show(...args) { hudNotes.push(args); } },
    actions: {
      sendFiles(paths) { seen.push(['send', ...paths]); },
      setPcApps(v) { seen.push(['papps', v]); },
    },
    folders: { ask(dir) { seen.push(['folder', dir]); } },
    win: {
      isDestroyed: () => false,
      webContents: { send(ch, payload) { seen.push([ch, payload]); } },
    },
    showWindow() { seen.push(['show']); },
    require(name) {
      assert.equal(name, './finder', 'startup loads only the Finder actions');
      return { install() { installs.push(name); } };
    },
    setTimeout(fn) { timer = fn; return fn; },
    clearTimeout(fn) { if (timer === fn) timer = null; },
  });
  for (const part of parts) vm.runInContext(part, ctx);
  const label = mesh ? 'Mesh' : 'Direct';
  const clear = () => { seen.length = 0; hudNotes.length = 0; };
  const flush = () => { const fn = timer; timer = null; if (fn) fn(); };
  const open = (url) => {
    let claimed = false;
    app.emit('open-url', { preventDefault() { claimed = true; } }, url);
    return claimed;
  };
  const queued = () => vm.runInContext('linkQueue.length', ctx);

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fork-link-'));
  const dir = path.resolve(base, 'My Folder', 'Документы');
  const file = path.resolve(dir, 'отчёт.txt');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, 'x');
  const hex = (p) => Buffer.from(p).toString('hex');
  const fork = 'alexfoxtm-twindesk://';
  const up = 'macshare://';
  const folderUrl = `share-folder?h=${hex(dir)}`;
  const sendUrl = `send-files?h=${hex(file)}`;
  const kinds = [folderUrl, sendUrl, 'pc-app/dock-id', 'pc-app/phone%3Acom.example.app'];
  try {
    for (const kind of kinds) {
      assert.equal(open(up + kind), false, `${label} ignores macshare ${kind} without preventDefault`);
      assert.deepEqual(seen, [], label);
      assert.deepEqual(hudNotes, [], label);
    }

    clear();
    assert.equal(open(fork + folderUrl), true, `${label} claims share-folder`);
    assert.deepEqual(seen, [['folder', dir]], `${label} share-folder keeps spaces and non-ASCII`);

    clear();
    assert.equal(open(fork + sendUrl), true, `${label} claims send-files`);
    if (mesh) {
      assert.deepEqual(seen, [], `${label} waits for the recipient picker`);
      const picked = () => seen.map(([ch, payload]) => (payload === undefined ? [ch] : [ch, Array.from(payload)]));
      flush();
      assert.deepEqual(picked(), [['show'], ['sendPick', [file]]], `${label} shows the window, then asks; keeps spaces and non-ASCII`);
      flush();
      assert.deepEqual(picked(), [['show'], ['sendPick', [file]]], `${label} asks once`);
    } else {
      assert.deepEqual(seen, [['send', file]], `${label} sends to the connected peer and keeps spaces and non-ASCII`);
      clear();
      peer.current = null;
      assert.equal(open(fork + sendUrl), true, `${label} claims send-files with no peer`);
      assert.deepEqual(seen, [], `${label} does not send with no peer`);
      assert.equal(hudNotes.length, 1, `${label} says it is not connected`);
      assert.equal(hudNotes[0][0], 'away');
      assert.equal(hudNotes[0][1].key, 'Not connected');
      assert.equal(hudNotes[0][2].key, 'Open TwinDesk on the other computer first');
      peer.current = { name: 'Peer' };
    }

    clear();
    assert.equal(open(fork + 'pc-app/dock-id'), true, `${label} claims a Dock app`);
    assert.deepEqual(seen, [['pc', 'dock-id']], `${label} opens the Dock app`);
    // Apps off: the link turns them on. In Multi-device as the app's own change, not a person's switch
    // (pairsync-mesh.js byApp), or with nothing connected it would count for a paired device.
    clear();
    ctx.settings.papps.on = false;
    if (mesh) ctx.pairSync = { byApp(fn) { seen.push(['byApp']); fn(); } };
    open(fork + 'pc-app/dock-id');
    assert.deepEqual(seen.map(([k]) => k), mesh ? ['byApp', 'papps', 'pc'] : ['papps', 'pc'], `${label} turns Apps on for it`);
    ctx.settings.papps.on = true;

    clear();
    assert.equal(open(fork + 'pc-app/phone%3Acom.example.app'), true, `${label} claims a phone app`);
    assert.deepEqual(seen, [['phone', 'com.example.app', 'Example']], `${label} opens the phone app`);

    // A profile window's Dock id is phone:<package>#<serial>: it never opens the personal copy and
    // never turns PC apps on.
    clear();
    ctx.settings.papps.on = false;
    assert.equal(open(fork + 'pc-app/phone%3Acom.example.app%2312'), true, `${label} claims a profile phone id`);
    assert.deepEqual(seen, [], `${label} opens nothing for a profile phone id`);
    if (!mesh) assert.equal(hudNotes.at(-1)?.[1].key, "This phone can't open this kind of app in a window.");
    assert.equal(ctx.settings.papps.on, false, `${label} does not turn PC apps on`);
    ctx.settings.papps.on = true;

    clear();
    ctx.svc = null;
    assert.equal(open(fork + 'pc-app/queued'), true, `${label} claims a link before it is ready`);
    assert.equal(queued(), 1, `${label} queues one link`);
    assert.deepEqual(seen, [], `${label} does not dispatch while waiting`);
    assert.equal(open(up + 'pc-app/queued'), false, `${label} does not queue macshare`);
    assert.equal(queued(), 1, `${label} macshare does not join the queue`);
    // A malformed link is ignored, before startup and after: replayed first, it must not stop the rest.
    assert.equal(open(fork + 'pc-app/%'), true, `${label} claims a malformed link`);
    vm.runInContext('linkQueue.reverse()', ctx);
    ctx.svc = svc;
    app.isPackaged = true;
    vm.runInContext(drain, ctx);
    assert.deepEqual(registered, ['alexfoxtm-twindesk'], `${label} registers only the fork scheme`);
    assert.deepEqual(installs, mesh ? [] : ['./finder'], `${label} installs the Finder actions where it owns them`);
    assert.equal(queued(), 0, `${label} queue is emptied`);
    assert.deepEqual(seen, [['pc', 'queued']], `${label} handles the queued link once`);
    vm.runInContext(drain, ctx);
    assert.deepEqual(seen, [['pc', 'queued']], `${label} does not handle the queued link again`);

    clear();
    ctx.settings.papps.on = false;
    assert.doesNotThrow(() => open(fork + 'pc-app/%'), `${label} ignores a malformed link`);
    assert.deepEqual(seen, [], `${label} opens nothing for it and leaves PC apps alone`);
    ctx.settings.papps.on = true;
    assert.equal(open(fork + 'pc-app/My%20App'), true);
    assert.deepEqual(seen, [['pc', 'My App']], `${label} still decodes a real id`);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

test('fork links are claimed and dispatched; macshare links are ignored', () => {
  exercise(false);
  exercise(true);
});

test('the Mac registers one protocol, the fork scheme', () => {
  for (const [file, label] of [['../main.js', 'Direct'], ['../mesh/main.js', 'Mesh']]) {
    const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
    onlyForkScheme(source, label);
    // A second registration just before the packaged guard runs outside the startup slice above.
    const reg = source.indexOf("app.setAsDefaultProtocolClient('alexfoxtm-twindesk')");
    const guard = source.lastIndexOf('if (app.isPackaged)', reg);
    const extra = source.slice(0, guard) + "if (app.isPackaged) app.setAsDefaultProtocolClient('macshare');\n  " + source.slice(guard);
    assert.throws(() => onlyForkScheme(extra, label), /registers one protocol/, `${label} catches a registration before the guard`);
  }
  // The modules the main files load register nothing.
  for (const dir of ['..', '../mesh']) {
    for (const name of fs.readdirSync(path.join(__dirname, dir))) {
      if (!name.endsWith('.js') || name === 'main.js') continue;
      const source = fs.readFileSync(path.join(__dirname, dir, name), 'utf8');
      assert.equal(registrations(source), 0, `${path.join('mac', dir, name)} registers no protocol`);
    }
  }
});
