// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Synthetic diagnostics for shared/redact-diagnostics.js. No real credentials.
// Run: node shared/test/redact-diagnostics.js
'use strict';

const assert = require('assert');
const { redactDiagnostics } = require('../redact-diagnostics.js');

const marker = 'SYNTHETIC_SECRET_MARKER';
const kept = '9007199254740993';

function hidden(text) {
  const out = redactDiagnostics(text);
  assert.equal(out.includes(marker), false, out);
  return out;
}

const quoted = JSON.stringify({ password: `a"b ${marker}` }) + '\nfixture reason';
assert.equal(hidden(quoted).includes('fixture reason'), true);

const serialized = JSON.stringify({ detail: JSON.stringify({ password: `a"b ${marker}` }) });
hidden(serialized);

const nestedObject = JSON.stringify({ credentials: { kind: 'synthetic', value: `sample ${marker}` } });
hidden(nestedObject);

const standalone = JSON.stringify(JSON.stringify({ password: marker, reason: 'profiles missing' }));
const decoded = hidden(standalone);
assert.equal(decoded.includes('profiles missing'), true);
assert.equal(decoded.startsWith('"'), false, decoded);

const escapedOnly = `"{\\"password\\":\\"${marker}\\"}"`;
hidden(escapedOnly);

const pretty = `{\n  "id": ${kept},\n  "note": "ready"\n}\n`;
assert.equal(redactDiagnostics(pretty), pretty);

const beside = `{\n  "id": ${kept},\n  "password": "${marker}"\n}\n`;
const mixed = hidden(beside);
assert.equal(mixed.includes(kept), true, mixed);
assert.match(mixed, /\n {2}"id": 9007199254740993/);

const harmlessString = JSON.stringify(JSON.stringify({ id: Number(kept), note: 'ready' }));
// The integer cannot survive JSON.stringify(Number), so keep it as text inside the string.
const harmlessSerialized = `"{\\"id\\":${kept},\\"note\\":\\"ready\\"}"`;
assert.equal(redactDiagnostics(harmlessSerialized), harmlessSerialized);
assert.equal(redactDiagnostics(harmlessString).includes(marker), false);

const prose = 'the secret is not a field\nprofiles missing\n';
assert.equal(redactDiagnostics(prose), prose);

assert.equal(hidden(`password=${marker}`), 'password=[redacted]');
assert.equal(hidden(`Authorization: Bearer ${marker}`).includes(marker), false);

const key = `-----BEGIN PRIVATE KEY-----\n${marker}\n-----END PRIVATE KEY-----`;
assert.equal(redactDiagnostics(key).includes(marker), false);

let deep = { password: marker };
for (let i = 0; i < 12; i++) deep = { wrap: deep };
hidden(JSON.stringify(deep));

let harmlessDeep = { id: kept };
for (let i = 0; i < 12; i++) harmlessDeep = { wrap: harmlessDeep };
const deepText = JSON.stringify(harmlessDeep).replace(`"id":"${kept}"`, `"id":${kept}`);
assert.equal(redactDiagnostics(deepText), deepText);

const array = JSON.stringify([{ token: marker, id: kept }]);
const arrayOut = hidden(array);
assert.equal(arrayOut.includes(kept), true, arrayOut);

console.log('redact-diagnostics: ok');
