// TwinDesk — GPL-3.0, see LICENSE.
// Run with node mac/test/mac-backend-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { T } = require('../../shared/protocol.js');
const { DragIn } = require('../dragin.js');

test('pending drag writes follow their own files, including duplicate and failed arrivals', (t) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'drag-out-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const drag = randomUUID();
  const sent = [], written = [], checked = [], remembered = [];
  const items = [{ name: 'A', dir: true }, { name: 'AB', dir: true }];
  const d = new DragIn({
    server: Object.assign(new EventEmitter(), { sendToClient: m => sent.push(m) }),
    helper: Object.assign(new EventEmitter(), {
      request(op, payload) {
        assert.equal(op, 'dragStart');
        assert.deepEqual(payload, { drag, items });
        return Promise.resolve();
      },
      send: (op, result) => written.push({ op, ...result }),
    }),
    getSettings: () => ({ files: { acceptDrops: true } }),
    reserveFileWrite: () => ({ checkChild: p => checked.push(path.relative(out, p)), release() {} }),
    remember: r => remembered.push(r),
  });
  d.isDriven = () => true;
  const list = ['A/one', 'AB/sub/two', 'A/three'].map((rel, i) => ({ drag, rel, id: String(i), size: 1 }));
  d._start({ drag, items, list, dirs: ['AB', 'AB/sub', 'A', 'A/empty'] });
  const root = d.cur.root;
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [one, two, three] = list;
  fs.writeFileSync(d.tmpFor(one), '1');
  fs.writeFileSync(d.tmpFor(two), '2');
  assert.ok(d.tmpFor(three));
  d._write(0, path.join(out, 'first'));
  d._write(1, path.join(out, 'second'));
  const tries = t.mock.method(d, '_tryWrite');
  d.arrived(one, true);
  d.arrived(one, true);
  d.arrived({ ...three, id: 'wrong' }, false);
  assert.deepEqual(written, []);
  assert.ok(tries.mock.calls.every(c => c.arguments[0] === 0));
  d.arrived(two, true);
  assert.deepEqual(written, [{ op: 'dragWritten', drag, index: 1 }]);
  d.arrived(three, false);
  const error = '1 file(s) didn’t arrive';
  assert.deepEqual(written[1], { op: 'dragWritten', drag, index: 0, error });
  assert.deepEqual(checked, ['second/sub', 'second/sub/two', 'first/empty', 'first/one']);
  assert.equal(fs.readFileSync(path.join(out, 'second/sub/two'), 'utf8'), '2');
  assert.ok(fs.statSync(path.join(out, 'first/empty')).isDirectory());
  assert.deepEqual(remembered.map(r => [r.name, r.size, r.error]), [['AB', 1, null], ['A', 2, error]]);
  const dest = rel => path.join(out, rel).replace(os.homedir(), '~');
  assert.deepEqual(sent, [
    { t: T.FILE_DONE, id: two.id, ok: true, path: dest('second/sub/two') },
    { t: T.FILE_DONE, id: one.id, ok: true, path: dest('first/one') },
    { t: T.FILE_DONE, id: three.id, ok: false, error: 'not received' },
    { t: T.DRAG_END, drag, result: 'failed' },
  ]);
});

test('Direct notification app order refreshes on posts and stays private to each view', (t) => {
  const load = Module._load;
  const stub = t.mock.method(Module, '_load', function (id, ...args) {
    return id === 'electron' ? {} : load.call(this, id, ...args);
  });
  const { Notifs } = require('../notifs.js');
  const n = new Notifs({ server: new EventEmitter(), helper: new EventEmitter(), getSettings: () => ({ notifs: {} }) });
  stub.mock.restore();
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (let i = 0; i < 200; i++) n._local({ app: String(i) });
  const scans = t.mock.method(n.apps, 'values');
  const first = n.view.apps;
  assert.equal(first.length, 40);
  first.reverse();
  assert.equal(n.view.apps[0].app, '0');
  assert.equal(scans.mock.callCount(), 1);
  now++;
  n._local({ app: '100', appName: 'Renamed' });
  assert.deepEqual(n.view.apps[0], { app: '100', appName: 'Renamed', at: now });
  n._local({ app: '200' });
  assert.deepEqual(n.view.apps.slice(0, 3).map(a => a.app), ['100', '200', '1']);
});
