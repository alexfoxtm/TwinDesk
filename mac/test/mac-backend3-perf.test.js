// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const { test } = require('node:test');
const { compileFunction } = require('node:vm');

// Exercise the real handlers with local substitutes for Electron, Spotlight and file access.
function load(name, mocks, json = JSON) {
  const filename = require.resolve(name);
  const local = createRequire(filename);
  const mod = {};
  const run = compileFunction(fs.readFileSync(filename, 'utf8'), ['module', 'require', '__dirname', 'JSON'], { filename });
  run(mod, id => mocks[id] || local(id), path.dirname(filename), json);
  return mod.exports;
}

test('Direct IPC stops at 1000 absolute paths and compares only matching unavailable portal IDs', () => {
  let sent, writes = 0, encoded = 0;
  const { setupIpc } = load('../ipc', {
    electron: { ipcMain: { handle() {}, on() {} } },
    './store': { saveSettings() { writes++; } },
  }, { stringify(v) { encoded++; return JSON.stringify(v); } });
  const saved = Array.from({ length: 32 }, (_, i) => ({
    id: 'rule' + i, source: { display: '1', side: 'left', from: i / 32, to: (i + 1) / 32 },
    target: { display: '2', side: 'right', from: 0, to: 1 }, modifiers: ['Command'], key: '',
  }));
  const settings = { kvm: { portalsByPeer: { peer: saved } } };
  const actions = setupIpc({
    settings, state: { connect: {} }, pushState() {},
    server: Object.assign(new EventEmitter(), { current: { deviceId: 'peer' } }),
    kvm: { mode: 'home', map: { mine: [], theirs: [] }, config() {} },
    fileSend: { send(list) { sent = list; } },
  });
  const paths = Array.from({ length: 1000 }, (_, i) => '/folder/' + (i % 99));
  const input = [null, paths[0], 'relative', ...paths.slice(1)];
  Object.defineProperty(input, input.length, { get() { assert.fail('read past the cap'); } });
  actions.sendFiles(input);
  assert.deepEqual(sent, paths);

  const kept = saved.slice(1).reverse();
  actions.setPortals(kept);
  assert.deepEqual(settings.kvm.portalsByPeer.peer, kept);
  assert.ok(encoded <= 2 * kept.length);
  actions.setPortals([{ ...kept[0], key: 'KeyA' }]);
  assert.equal(writes, 1, 'a matching ID cannot authorize an edit');
  assert.deepEqual(settings.kvm.portalsByPeer.peer, kept);
});

test('ReZume takes the first 20 absolute hits, skips missing files and checks all last-use ties', async () => {
  const hits = Array.from({ length: 21 }, (_, i) => '/folder' + i + '/report.pdf');
  const stats = [];
  const used = ['2026-01-02', '2026-01-03', '2026-01-02', '2026-01-02'];
  const { create } = load('../activity', {
    child_process: { execFile(cmd, args, options, done) {
      if (cmd === '/usr/bin/osascript') return done(null, JSON.stringify({ id: 'viewer', name: 'Viewer', title: 'report.pdf' }));
      if (cmd === '/usr/bin/mdfind') return done(null, ['relative', hits[0], '', ...hits.slice(1)].join('\n'));
      assert.equal(cmd, '/usr/bin/mdls');
      assert.deepEqual(args.slice(3), hits.slice(0, 20));
      done(null, used.join('\0'));
    } },
    fs: { statSync(p) {
      stats.push(p);
      if (p === hits[1]) throw new Error('gone');
      return { mtimeMs: p === hits[0] ? 1 : 2 };
    } },
  });
  const result = await create({ cfg: () => ({ docs: true }) }).detect();
  assert.equal(result.path, hits[2], 'first among tied newest modifications');
  assert.deepEqual(stats, [hits[1], hits[0], hits[2], hits[3]]);
});
