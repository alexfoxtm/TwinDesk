// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/notificon.js
'use strict';

const assert = require('assert');
const { IconsOut, IconsIn } = require('../notificon.js');

const prefix = 'data:image/png;base64,';
const good = prefix + 'abc+/=';

const out = new IconsOut();
assert.strictEqual(out.take('s1', 'app', good), good);
assert.strictEqual(out.take('s1', 'app', good), undefined);
assert.strictEqual(out.take('s1', 'other', good), good);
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

function nativeImage() {
  const native = {
    n: 0,
    createFromDataURL(url) {
      this.n += 1;
      return { isEmpty() { return String(url).includes('EMPTY'); }, url, n: this.n };
    },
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
inn3.for({ app: 'a0', icon: prefix + 'NEW' });
inn3.for({ app: 'fresh', icon: good });
assert.strictEqual(inn3.byApp.size, 200);
assert.strictEqual(inn3.byApp.has('a0'), true);
assert.strictEqual(inn3.byApp.has('a1'), false);
assert.strictEqual(inn3.byApp.has('fresh'), true);
assert.strictEqual(inn3.byApp.get('a0').url, prefix + 'NEW');

const inn4 = new IconsIn(nativeImage(), null);
assert.strictEqual(inn4.for({ app: 'z' }), undefined);

console.log('notificon: ok');
