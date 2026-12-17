// TwinDesk — GPL-3.0, see LICENSE.
// shared/otp-type.js: the one-time code TwinDesk already holds. latestCode is the stored string
// or '' when there is no code; typeLatest types it once through the given path, and does nothing
// when the code is empty. Run with: node shared/test/otp-type.js
'use strict';

const assert = require('assert');
const { latestCode, typeLatest } = require('../otp-type.js');

// latestCode: the stored string, or '' when the code is missing (or is not a string).
assert.strictEqual(latestCode({ code: '123456' }), '123456');
assert.strictEqual(latestCode({ code: '0' }), '0'); // a code that only looks falsy is still a code
assert.strictEqual(latestCode({ code: '' }), '');
assert.strictEqual(latestCode({}), '');
assert.strictEqual(latestCode({ code: 123456 }), ''); // a code is a string, never a number
assert.strictEqual(latestCode({ code: null }), '');
assert.strictEqual(latestCode(null), '');
assert.strictEqual(latestCode(undefined), '');

// typeLatest: calls the typer with that code, once, and reports that it typed.
{
  const typed = [];
  assert.strictEqual(typeLatest({ code: '123456' }, (code) => typed.push(code)), true);
  assert.deepStrictEqual(typed, ['123456']);
}

// typeLatest: does not call the typer when the code is empty.
for (const otp of [{ code: '' }, {}, null, undefined, { code: 123456 }]) {
  let calls = 0;
  assert.strictEqual(typeLatest(otp, () => { calls += 1; }), false, `no type for ${JSON.stringify(otp)}`);
  assert.strictEqual(calls, 0);
}

// typeLatest: no text-input path, nothing typed and nothing thrown.
assert.strictEqual(typeLatest({ code: '123456' }, null), false);
assert.strictEqual(typeLatest({ code: '123456' }, undefined), false);

console.log('otp-type: latestCode is the stored string or empty, typeLatest types it only once');
