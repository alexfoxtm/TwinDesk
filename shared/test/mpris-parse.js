// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mpris.js: the GVariant text that gdbus prints, parsed back to a field, a string list, or a number.
// Run: node shared/test/mpris-parse.js
'use strict';
const assert = require('assert');
const { _parse } = require('../mpris.js');

// gdbus prints a tuple of a dict: ({'key': <value>, ...},). The parsers look only inside the dict.
const fixture = (...entries) => `({${entries.join(', ')}},)`;

// field: a single- or double-quoted GVariant string, or '' when the key is absent.
assert.strictEqual(_parse.field(fixture(`'xesam:title': <'Song'>`), 'xesam:title'), 'Song');
assert.strictEqual(_parse.field(fixture(`'xesam:title': <"Song">`), 'xesam:title'), 'Song');
assert.strictEqual(_parse.field(fixture(`'xesam:title': <'a\\nb\\tc'>`), 'xesam:title'), 'a\nb\tc');
assert.strictEqual(_parse.field(fixture(`'xesam:title': <'Song'>`), 'xesam:album'), '');
assert.strictEqual(_parse.field(fixture(`'xesam:title': <@s 'Typed'>`), 'xesam:title'), 'Typed');

// list: a GVariant string array, or [] when the key is absent.
assert.deepStrictEqual(_parse.list(fixture(`'xesam:artist': <['One', 'Two']>`), 'xesam:artist'), ['One', 'Two']);
assert.deepStrictEqual(_parse.list(fixture(`'xesam:artist': <['One']>`), 'missing'), []);
assert.deepStrictEqual(_parse.list(fixture(`'xesam:artist': <@as ['Typed']>`), 'xesam:artist'), ['Typed']);

// num: a GVariant integer (including a negative one), or null when the key is absent.
assert.strictEqual(_parse.num(fixture(`'Position': <12345>`), 'Position'), 12345);
assert.strictEqual(_parse.num(fixture(`'Position': <-42>`), 'Position'), -42);
assert.strictEqual(_parse.num(fixture(`'Position': <12345>`), 'mpris:length'), null);
assert.strictEqual(_parse.num(fixture(`'Position': <@x 5000000>`), 'Position'), 5000000);
assert.strictEqual(_parse.num(fixture(`'Position': <int64 8800000>`), 'Position'), 8800000);

console.log('mpris-parse: ok');
