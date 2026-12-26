// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

test('duplicate drops skip occupied ranges and still claim each name exclusively', t => {
  const load = Module._load;
  t.mock.method(Module, '_load', function (id, ...args) {
    return id === 'electron' ? { shell: {}, screen: {} } : load.call(this, id, ...args);
  });
  const { Drop } = require('../drop.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drop-names-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const drop = { cfg: {}, server: { sendToClient() {} }, _remember(row) { this.last = row; } };
  const place = () => {
    const tmp = path.join(dir, 'incoming');
    fs.writeFileSync(tmp, 'incoming');
    Drop.prototype._place.call(drop, { name: 'copy.txt', tmp }, dir);
    assert.equal(drop.last.ok, true);
    return drop.last.name;
  };
  const probes = t.mock.method(fs, 'lstatSync');
  assert.equal(place(), 'copy.txt');
  for (let i = 2; i <= 20; i++) assert.equal(place(), `copy ${i}.txt`);
  assert.ok(probes.mock.callCount() < 100, 'a bounded number of probes per duplicate');

  const link = fs.linkSync;
  t.mock.method(fs, 'linkSync', (src, dest) => {
    if (dest.endsWith('copy 21.txt')) fs.writeFileSync(dest, 'external', { flag: 'wx' });
    link(src, dest);
  });
  fs.symlinkSync('missing', path.join(dir, 'copy 22.txt'));
  assert.equal(place(), 'copy 23.txt');
  assert.equal(fs.readFileSync(path.join(dir, 'copy 21.txt'), 'utf8'), 'external');
  assert.equal(fs.readlinkSync(path.join(dir, 'copy 22.txt')), 'missing');
  fs.unlinkSync(path.join(dir, 'copy.txt'));
  assert.equal(place(), 'copy.txt', 'retry a deleted original');
});
