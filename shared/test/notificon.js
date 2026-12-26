// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/notificon.js
'use strict';

const assert = require('assert');
const { IconsOut, IconsIn } = require('../notificon.js');

const prefix = 'data:image/png;base64,';
// A PNG header (2 × 2) so the picture-size check reads it before any decode.
const png = (w = 2, h = 2) => {
  const b = Buffer.alloc(32, 0);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
};
const good = prefix + png().toString('base64');
const newer = prefix + png(4, 4).toString('base64');

const out = new IconsOut();
assert.strictEqual(out.take('s1', 'app', good), good);
assert.strictEqual(out.take('s1', 'app', good), undefined);
assert.strictEqual(out.take('s1', 'other', good), good);
const bounded = new IconsOut();
for (let i = 0; i < 201; i++) bounded.take('s', 'app' + i, good);
assert.strictEqual(bounded.take('s', 'app0', 'nope'), undefined, 'an evicted app must validate again');
assert.strictEqual(bounded.take('s', 'app0', newer), newer);
const fresh = new IconsOut();
assert.strictEqual(fresh.take('s', 'a', 'nope'), undefined);
assert.strictEqual(fresh.take('s', 'a', good), good);
assert.strictEqual(out.take('s2', 'app', good), good);
assert.strictEqual(out.take('s2', 'app', null), undefined);
assert.strictEqual(out.take('s3', 'a', 'data:image/jpeg;base64,abc'), undefined);
assert.strictEqual(out.take('s3', 'b', prefix), undefined);
assert.strictEqual(out.take('s3', 'c', 'DATA:image/png;base64,abc'), undefined);
const longOk = prefix + 'A'.repeat(48000 - prefix.length);
const longBad = prefix + 'A'.repeat(48001 - prefix.length);
assert.strictEqual(longOk.length, 48000);
assert.strictEqual(out.take('s4', 'L', longOk), longOk);
assert.strictEqual(out.take('s4', 'L2', longBad), undefined);
assert.strictEqual(out.take('s4', 'sp', prefix + 'ab c'), undefined);
assert.strictEqual(out.take('s5', null, good), good);
assert.strictEqual(out.take('s5', null, good), undefined);
// Each device session keeps its own sent set: coming back to an earlier one does not resend.
assert.strictEqual(out.take('s1', 'app', good), undefined);

function nativeImage() {
  const native = {
    n: 0,
    createFromDataURL(url) {
      this.n += 1;
      return { isEmpty() { return String(url).includes('EMPTY'); }, url, n: this.n };
    },
    createEmpty() { return { isEmpty() { return true; } }; },
  };
  return native;
}

const native = nativeImage();
const inn = new IconsIn(native, 'fb');
const first = inn.for({ app: 'Mail', icon: good });
assert.strictEqual(first.url, good);
assert.strictEqual(inn.for({ app: 'Mail' }), first);
assert.strictEqual(inn.for({ app: 'Mail', icon: 'nope' }), first);
assert.strictEqual(inn.for({ app: 'Mail', icon: prefix + 'EMPTY' }), first);
assert.strictEqual(inn.for({ app: 'X', icon: prefix + 'EMPTY' }), 'fb');
assert.strictEqual(inn.for({ icon: good }), 'fb');
assert.strictEqual(inn.for({ app: 5, icon: good }), 'fb');
const key = 'B'.repeat(300);
const long = inn.for({ app: key + 'ZZ', icon: good });
const before = native.n;
assert.strictEqual(inn.for({ app: key }), long);
assert.strictEqual(inn.for({ app: key + 'Q' }), long);
assert.strictEqual(native.n, before);

const native2 = nativeImage();
const inn2 = new IconsIn(native2, 'fb');
for (let i = 0; i < 201; i++) inn2.for({ app: 'a' + i, icon: good });
assert.strictEqual(inn2.byApp.size, 200);
assert.strictEqual(inn2.byApp.has('a0'), false);
assert.strictEqual(inn2.byApp.has('a1'), true);
assert.strictEqual(inn2.byApp.has('a200'), true);

const native3 = nativeImage();
const inn3 = new IconsIn(native3, 'fb');
for (let i = 0; i < 200; i++) inn3.for({ app: 'a' + i, icon: good });
inn3.for({ app: 'a0', icon: newer });
inn3.for({ app: 'fresh', icon: good });
assert.strictEqual(inn3.byApp.size, 200);
assert.strictEqual(inn3.byApp.has('a0'), true);
assert.strictEqual(inn3.byApp.has('a1'), false);
assert.strictEqual(inn3.byApp.has('fresh'), true);
assert.strictEqual(inn3.byApp.get('a0').url, newer);

const inn4 = new IconsIn(nativeImage(), null);
assert.strictEqual(inn4.for({ app: 'z' }), undefined);

console.log('notificon: ok');
