// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pinyin search (shared/pinyin.js): a Chinese name is found by its initials and its syllables,
// a Latin name is unchanged, and an empty query matches nothing.
// Run with: node shared/test/pinyin.js
'use strict';
const assert = require('assert');
const P = require('../pinyin.js');

// A name of two common characters, by the initials and by the full syllables.
assert.strictEqual(P.match('张伟', 'zw'), true);
assert.strictEqual(P.match('张伟', 'zhangwei'), true);
assert.strictEqual(P.match('张伟', 'zhang'), true);
assert.strictEqual(P.match('张伟', 'wei'), true);
assert.strictEqual(P.match('张三', 'zs'), true);
assert.strictEqual(P.match('张三', 'zhangsan'), true);
// Case does not matter, and a space between the characters does not break the syllables.
assert.strictEqual(P.match('张伟', 'ZW'), true);
assert.strictEqual(P.match('张 伟', 'zhangwei'), true);
// A syllable the name does not have is not a match.
assert.strictEqual(P.match('张伟', 'wang'), false);
// A Latin name is unchanged: plain, case-insensitive substring, and nothing from the pinyin table.
assert.strictEqual(P.match('Alice', 'ali'), true);
assert.strictEqual(P.match('Alice', 'ALICE'), true);
assert.strictEqual(P.match('Alice', 'zs'), false);
assert.strictEqual(P.match('Bob Smith', 'bs'), false);
assert.strictEqual(P.match('Bob Smith', 'bobsmith'), false);
assert.strictEqual(P.match('Bob Smith', 'bob'), true);
assert.strictEqual(P.match('张abc', 'gab'), false);
assert.strictEqual(P.match('张abc', 'zhang'), true);
// An empty query matches nothing (the list shows everything on its own).
assert.strictEqual(P.match('张伟', ''), false);
assert.strictEqual(P.match('张伟', '   '), false);
assert.strictEqual(P.match('', ''), false);

console.log('pinyin: ok');
