// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mirror-drag.js: only the file the phone names for the gesture starts a Mac drag. A gesture
// with no name starts none, and an unrelated file offer from the same phone is never used.
// Run with: node shared/test/mirror-drag.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MirrorDrag } = require('../mirror-drag.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mirror-drag-'));
const dragged = [];
const sender = { startDrag: (item) => dragged.push(item) };
const nativeImage = { createFromPath: () => ({ resize: () => ({ isEmpty: () => false }) }) };
const drag = new MirrorDrag({ nativeImage, icon: 'icon.png', tmp: path.join(dir, 'tmp') });

try {
  // A Mac path, including one that exists, is not a drag payload.
  const file = path.join(dir, 'report.pdf');
  fs.writeFileSync(file, 'pdf');
  assert.strictEqual(drag.note({ t: 'phone.drag.file', name: 'report.pdf', path: file }), true);
  assert.strictEqual(drag.drag(sender), false, 'a path on this computer is not dragged');
  assert.strictEqual(dragged.length, 0);

  // A gesture with no name: no drag, and an unrelated offer from the same phone changes nothing.
  drag.note({ t: 'phone.drag.file' });
  drag.note({ t: 'file.offer', id: 'offer-1', name: 'unrelated.bin', size: 9 });
  assert.strictEqual(drag.drag(sender), false);
  assert.strictEqual(dragged.length, 0);

  // A name that arrives, then no name: the old name is gone, not kept for the next drag.
  drag.note({ t: 'phone.drag.file', name: 'first.txt', data: Buffer.from('one').toString('base64') });
  drag.note({ t: 'phone.drag.file', name: '' });
  assert.strictEqual(drag.drag(sender), false);
  assert.strictEqual(dragged.length, 0);

  // A named file with a concurrent unrelated offer: the named file is the payload, never the offer.
  drag.note({ t: 'phone.drag.file', name: 'note.txt', data: Buffer.from('hello').toString('base64') });
  drag.note({ t: 'file.offer', id: 'offer-2', name: 'unrelated.bin', size: 9 });
  assert.strictEqual(drag.drag(sender), true);
  assert.strictEqual(dragged.length, 1);
  assert.ok(dragged[0].file.endsWith(`${path.sep}tmp${path.sep}note.txt`));
  assert.strictEqual(fs.readFileSync(dragged[0].file, 'utf8'), 'hello');
  assert.ok(!dragged[0].file.includes('unrelated'));
  // Used once.
  assert.strictEqual(drag.drag(sender), false);

  // Neither a path nor content, and a path that is not there: no drag.
  drag.note({ t: 'phone.drag.file', name: 'empty.txt' });
  assert.strictEqual(drag.drag(sender), false);
  drag.note({ t: 'phone.drag.file', name: 'gone.txt', path: path.join(dir, 'missing.txt') });
  assert.strictEqual(drag.drag(sender), false);
  assert.strictEqual(dragged.length, 1);

  // The phone's own message is ours; a file offer is not.
  assert.strictEqual(drag.note({ t: 'file.offer' }), false);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('mirror-drag: ok');
