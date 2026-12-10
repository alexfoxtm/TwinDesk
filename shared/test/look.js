// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/look.js
'use strict';

const assert = require('assert');
const { THEMES, STYLES, FALLBACK, ACCENTS, style, theme, accent, osAccent, view, applyTheme } = require('../look.js');

assert.deepStrictEqual(THEMES, ['system', 'light', 'dark']);
assert.deepStrictEqual(STYLES, ['glass', 'simple']);
assert.strictEqual(FALLBACK, '#0a84ff');
assert.deepStrictEqual(ACCENTS, [
  '#0a84ff', '#5e5ce6', '#bf5af2', '#d6409f', '#ff375f', '#ff453a', '#ff7a59',
  '#ff9f0a', '#30d158', '#00c7be', '#32ade6', '#ac8e68', '#8e8e93',
]);

assert.strictEqual(style('glass'), 'glass');
assert.strictEqual(style('simple'), 'simple');
for (const value of ['Glass', 'SIMPLE', '', null]) {
  assert.strictEqual(style(value), 'glass', `style(${JSON.stringify(value)})`);
}

assert.strictEqual(theme('system'), 'system');
assert.strictEqual(theme('light'), 'light');
assert.strictEqual(theme('dark'), 'dark');
for (const value of ['Light', 'DARK', null]) {
  assert.strictEqual(theme(value), 'system', `theme(${JSON.stringify(value)})`);
}

assert.strictEqual(accent('#0A84FF'), '#0a84ff');
assert.strictEqual(accent('#0a84ff'), '#0a84ff');
for (const value of ['#0a84f', '#0a84fff', '0a84ff', '#abcdeg', '', null]) {
  assert.strictEqual(accent(value), '', `accent(${JSON.stringify(value)})`);
}

assert.strictEqual(osAccent(null), '');
assert.strictEqual(osAccent({}), '');
assert.strictEqual(osAccent({ getAccentColor() { throw new Error('accent unavailable'); } }), '');
for (const value of ['abc', '#aabbcc', 1]) {
  assert.strictEqual(osAccent({ getAccentColor: () => value }), '', `osAccent(${JSON.stringify(value)})`);
}
assert.strictEqual(osAccent({ getAccentColor: () => 'aabbccdd' }), '#aabbcc');
assert.strictEqual(osAccent({ getAccentColor: () => 'AABBCCDD' }), '#aabbcc');

const { accents, ...defaultView } = view(null);
assert.strictEqual(accents, ACCENTS);
assert.deepStrictEqual(defaultView, {
  style: 'glass', theme: 'system', accent: '', os: '#0a84ff', color: '#0a84ff', font: '', bigText: false,
});

const systemPreferences = { getAccentColor: () => '112233ff' };
const { accents: chosenAccents, ...chosenView } = view({ style: 'simple', theme: 'dark', accent: '#FF375F' }, systemPreferences);
assert.strictEqual(chosenAccents, ACCENTS);
assert.deepStrictEqual(chosenView, {
  style: 'simple', theme: 'dark', accent: '#ff375f', os: '#112233', color: '#ff375f', font: '', bigText: false,
});

const { accents: fallbackAccents, ...fallbackView } = view({ accent: '#zzzzzz', style: 'nope', theme: 'nope' }, systemPreferences);
assert.strictEqual(fallbackAccents, ACCENTS);
assert.deepStrictEqual(fallbackView, {
  style: 'glass', theme: 'system', accent: '', os: '#112233', color: '#112233', font: '', bigText: false,
});

assert.doesNotThrow(() => applyTheme(null, 'dark'));

let themeWrites = 0;
const alreadyDark = {
  get themeSource() { return 'dark'; },
  set themeSource(value) { themeWrites += 1; },
};
applyTheme(alreadyDark, 'dark');
assert.strictEqual(themeWrites, 0);

const nativeTheme = { themeSource: 'light' };
applyTheme(nativeTheme, 'nope');
assert.strictEqual(nativeTheme.themeSource, 'system');
applyTheme(nativeTheme, 'dark');
assert.strictEqual(nativeTheme.themeSource, 'dark');

console.log('look: ok');
