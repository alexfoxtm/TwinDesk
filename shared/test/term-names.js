// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/term-names.js, the local set/alias contract: a nickname is cleaned before it is kept,
// saved and turned into an SSH alias by sshconfig.aliasFor (fork scope: alexfoxtm-twindesk-<slug>);
// a nickname whose alias another computer already goes by is refused and changes nothing.
// Run: node shared/test/term-names.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { termNames } = require('../term-names.js');
const SshConfig = require('../sshconfig.js');

// A fake bus, mesh, in-memory settings and save, so the test stays local: no sockets, no files.
function fixture(ids, opts = {}) {
  const settings = { termNames: { list: {}, at: 0 } };
  const sent = [];
  const peers = ids.map((id) => ({
    id, mesh: true,
    send: (m) => { sent.push({ to: id, m }); return true; },
  }));
  const mesh = { peers: () => peers };
  const e = new EventEmitter();
  const bus = { on: (ev, fn) => e.on(ev, fn), onPeer: (ev, fn) => e.on('peer:' + ev, fn) };
  const changed = [];
  let saves = 0;
  const n = termNames({
    bus, mesh, selfId: 'SELF',
    settings: () => settings,
    save: () => { saves++; },
    isPhone: () => false,
    names: () => opts.names || {},
    onChange: (list) => changed.push(list),
    scope: opts.scope || 'fork',
  });
  return { n, settings, changed, sent, saves: () => saves };
}

// Main path: extra spaces and punctuation are cleaned, the nickname is saved, gets the
// fork-scoped alias, and the changed id is reported.
{
  const f = fixture(['M', 'P'], { names: { M: 'Office Mac', P: 'Phone Desk' } });
  assert.deepStrictEqual(f.n.set('M', '  Office   Mac!!  '), { ok: true });
  assert.deepStrictEqual(f.settings.termNames.list, { M: 'Office Mac' }, 'kept cleaned, not as typed');
  assert.deepStrictEqual(f.changed, [['M']], 'the changed id is reported once');
  assert.strictEqual(f.saves(), 1, 'saved once');
  assert.strictEqual(f.n.nick('M'), 'Office Mac');
  assert.strictEqual(f.n.alias('M', 'Ignored Device Name'), 'alexfoxtm-twindesk-office-mac',
    'the fork-scoped alias is the cleaned nickname, not the device name');
  assert.strictEqual(f.n.alias('M', 'Ignored Device Name'), SshConfig.aliasFor('Office Mac', 'M', 'fork'),
    'the fixture matches sshconfig.aliasFor');
}

// Failure path: a second computer seeking an alias another computer already goes by is
// refused with `taken`; nothing is saved and its current nickname and alias stay.
{
  const f = fixture(['M', 'P'], { names: { M: 'Office Mac', P: 'Phone Desk' } });
  assert.deepStrictEqual(f.n.set('M', 'Office Mac'), { ok: true });
  assert.deepStrictEqual(f.n.set('P', 'Phone Desk'), { ok: true });
  const before = JSON.parse(JSON.stringify(f.settings.termNames));
  const savesBefore = f.saves();
  const changedBefore = f.changed.length;

  assert.deepStrictEqual(f.n.set('P', '  office   MAC!!  '), { ok: false, why: 'taken' },
    'the alias matches M case-insensitively');
  assert.strictEqual(f.saves(), savesBefore, 'a refused nickname is not saved');
  assert.deepStrictEqual(f.settings.termNames, before, 'settings are unchanged');
  assert.strictEqual(f.changed.length, changedBefore, 'no change is reported');
  assert.strictEqual(f.n.nick('P'), 'Phone Desk', 'P keeps its nickname');
  assert.strictEqual(f.n.alias('P', 'Phone Desk'), 'alexfoxtm-twindesk-phone-desk', 'P keeps its alias');
}

// A computer with no nickname still goes by its device name.
{
  const f = fixture(['M', 'P'], { names: { M: 'Office Mac', P: 'Phone Desk' } });
  assert.deepStrictEqual(f.n.set('P', 'office mac'), { ok: false, why: 'taken' },
    'the alias matches M\'s device name');
  assert.strictEqual(f.saves(), 0, 'a device-name clash is not saved');
  assert.strictEqual(f.n.nick('M'), '', 'M keeps no nickname');
  assert.strictEqual(f.n.alias('M', 'Office Mac'), 'alexfoxtm-twindesk-office-mac');
}

console.log('term-names: passed');
