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
assert.equal(decoded.trim()[0], '"', decoded);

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

const encodedKey = `{"pass\\u0077ord":"${marker}","reason":"a\\/b"}`;
const encodedOut = hidden(encodedKey);
assert.equal(encodedOut.includes('a\\/b'), true, encodedOut);

const inner = `{"password":"${marker}","reason":"a\\/b"}`;
const prefixed = JSON.stringify({ detail: `see ${inner} tail` });
const prefixedOut = hidden(prefixed);
assert.equal(prefixedOut.includes(marker), false, prefixedOut);
assert.equal(prefixedOut.includes('a\\\\/b'), true, prefixedOut);
assert.equal(prefixedOut.includes('tail'), true, prefixedOut);

const truncated = `-----BEGIN PRIVATE KEY-----\n${marker}\nnot the end`;
assert.equal(redactDiagnostics(truncated).includes(marker), false);
assert.equal(redactDiagnostics(`-----BEGIN PRIVATE KEY-----\n${marker}\n-----END PRIVATE KEY-----\nkept`).includes('kept'), true);

const harmlessEscape = '{"note":"caf\\u00e9"}';
assert.equal(redactDiagnostics(harmlessEscape), harmlessEscape);

const messy = `${'{'.repeat(200000)} password=${marker}`;
assert.equal(hidden(messy).includes(marker), false);

assert.equal(hidden(`api_key=${marker}`).includes(marker), false);
assert.equal(hidden(`X-Api-Key: ${marker}`).includes(marker), false);
assert.equal(hidden(`Cookie: session=${marker}; theme=light`).includes(marker), false);
assert.equal(hidden(`Bearer ${marker}`).includes(marker), false);
assert.equal(hidden(`password: two words ${marker}`).includes(marker), false);
assert.equal(redactDiagnostics('the session token is not assigned\n'), 'the session token is not assigned\n');

const quotedHeader = `{"note":"authorization: ${marker}","reason":"profiles missing"}`;
const quotedOut = hidden(quotedHeader);
assert.equal(quotedOut.includes('profiles missing'), true, quotedOut);
assert.equal(quotedOut.includes(marker), false, quotedOut);

const open = `{"password":"${marker}"`;
assert.equal(redactDiagnostics(open).includes(marker), false);

let escapedDeep = JSON.stringify({ password: marker });
for (let i = 0; i < 12; i++) escapedDeep = JSON.stringify({ wrap: escapedDeep });
assert.equal(redactDiagnostics(escapedDeep).includes(marker), false);

const bearerEscaped = `bearer\\t${marker}\nfixture reason stays visible`;
const bearerOut = hidden(bearerEscaped);
assert.equal(bearerOut.includes('fixture reason stays visible'), true, bearerOut);

const quotedLines = `password='${marker}\nstill secret'\nfixture reason stays visible`;
const quotedLinesOut = hidden(quotedLines);
assert.equal(quotedLinesOut.includes('fixture reason stays visible'), true, quotedLinesOut);
assert.equal(quotedLinesOut.includes('still secret'), false, quotedLinesOut);

const authorizationEscaped = `authorization\\u0020${marker}\nfixture reason stays visible`;
const authorizationOut = hidden(authorizationEscaped);
assert.equal(authorizationOut.includes('fixture reason stays visible'), true, authorizationOut);

const openNeighbor = `{\npassword=${marker}\nfixture reason stays visible\n`;
const openNeighborOut = hidden(openNeighbor);
assert.equal(openNeighborOut.includes('fixture reason stays visible'), true, openNeighborOut);

const splitSecret = `{"password":\n"${marker}"\nfixture reason stays visible\n`;
const splitOut = hidden(splitSecret);
assert.equal(splitOut.includes('fixture reason stays visible'), true, splitOut);
assert.equal(splitOut.includes(marker), false, splitOut);

const cutRecord = `status before\n{"note":"profiles missing","password":\n"${marker}`;
const cutOut = hidden(cutRecord);
assert.equal(cutOut.includes('status before'), true, cutOut);
assert.equal(cutOut.includes('profiles missing'), false, cutOut);
assert.equal(cutOut.includes(marker), false, cutOut);

console.log('redact-diagnostics: ok');
