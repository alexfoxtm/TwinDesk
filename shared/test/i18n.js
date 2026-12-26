// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const I18n = require('../i18n.js');

assert.strictEqual(I18n.resolveLanguage('', 'zh-CN'), 'zh-CN');
assert.strictEqual(I18n.resolveLanguage('', 'zh_Hans_SG'), 'zh-CN');
assert.strictEqual(I18n.resolveLanguage('', 'zh-SG'), 'zh-CN');
for (const system of ['zh-TW', 'zh_HK', 'zh-MO', 'zh-Hant', 'zh-Hant-TW', 'zh-Hant-HK', 'zh-Hant-MO', 'zh-Hant-CN', 'ZH_hant_US']) {
  assert.strictEqual(I18n.resolveLanguage('', system), 'zh-TW', `${system} selects Traditional Chinese`);
}
for (const system of ['zh', 'zh-CN', 'zh-SG', 'zh-Hans', 'zh-Hans-TW', 'zh-Hans-HK']) {
  assert.strictEqual(I18n.resolveLanguage('', system), 'zh-CN', `${system} keeps Simplified Chinese`);
}
assert.strictEqual(I18n.resolveLanguage('en', 'zh-TW'), 'en');
assert.strictEqual(I18n.resolveLanguage('zh-CN', 'zh-Hant-HK'), 'zh-CN');
assert.strictEqual(I18n.resolveLanguage('zh-TW', 'zh-CN'), 'zh-TW');
assert.strictEqual(I18n.resolveLanguage('../zh-TW', 'zh-Hant-TW'), 'zh-TW');
assert.strictEqual(I18n.resolveLanguage('', 'fr-FR'), 'en');
assert.strictEqual(I18n.resolveLanguage('en', 'zh-CN'), 'en');
assert.strictEqual(I18n.resolveLanguage('zh-CN', 'en-US'), 'zh-CN');
assert.strictEqual(I18n.resolveLanguage('../evil', 'en-US'), 'en');
assert.strictEqual(I18n.resolveLanguage(null, null), 'en');
for (const system of ['pt-BR', 'pt_BR', 'pt', 'pt-PT']) assert.strictEqual(I18n.resolveLanguage('', system), 'pt-BR', `${system} selects Brazilian Portuguese`);
assert.strictEqual(I18n.resolveLanguage('pt-BR', 'en-US'), 'pt-BR');
assert.strictEqual(I18n.resolveLanguage('', 'ptx'), 'en');
assert.strictEqual(I18n.savedLanguage('pt-br'), '', 'saved preferences are exact');
for (const [system, language] of [['de', 'de'], ['de_AT', 'de'], ['de-CH', 'de'], ['es', 'es'], ['es-MX', 'es'], ['es-419', 'es']]) {
  assert.strictEqual(I18n.resolveLanguage('', system), language);
  assert.strictEqual(I18n.resolveLanguage('en', system), 'en', 'an explicit choice overrides the system');
}
assert.strictEqual(I18n.resolveLanguage('es', 'de-CH'), 'es');
assert.strictEqual(I18n.resolveLanguage('', 'des'), 'en', 'the full language subtag must match');
for (const system of ['he', 'he-IL', 'he_IL', 'iw', 'iw-IL']) assert.strictEqual(I18n.resolveLanguage('', system), 'he', `${system} selects Hebrew`);
assert.strictEqual(I18n.resolveLanguage('he', 'en-US'), 'he');
assert.strictEqual(I18n.resolveLanguage('', 'hebrew'), 'en', 'the full language subtag must match');
assert.strictEqual(I18n.isRtl('he'), true);
assert.strictEqual(I18n.isRtl('en'), false);
assert.strictEqual(I18n.create('he').dir, 'rtl');
for (const system of ['pa', 'pa-IN', 'pa-CA', 'pa_Guru_IN', 'pa-Guru', 'pa-Guru-PK']) assert.strictEqual(I18n.resolveLanguage('', system), 'pa', `${system} selects Punjabi`);
// Pakistani Punjabi reads Shahmukhi, not the catalog's Gurmukhi: English unless Punjabi is picked.
for (const system of ['pa-PK', 'pa-Arab', 'pa-Arab-PK', 'pa_Arab_PK', 'pa-Deva', 'pa-Deva-IN', 'pa-Latn', 'pap', 'pap-PK']) assert.strictEqual(I18n.resolveLanguage('', system), 'en', `${system} stays English`);
assert.strictEqual(I18n.resolveLanguage('pa', 'pa-PK'), 'pa', 'picked Punjabi still applies');
assert.strictEqual(I18n.resolveLanguage('pa', 'en-US'), 'pa');
assert.strictEqual(I18n.create('pa').dir, 'ltr');
assert.strictEqual(I18n.create('en').dir, 'ltr');

const catalogs = { en: { hello: 'Hello {name}', missing: 'English fallback', empty: 'English empty' }, 'zh-CN': { hello: '你好，{name}', empty: '' } };
const zh = I18n.create('zh-CN', catalogs);
assert.strictEqual(zh.t('hello', { name: '电脑 A' }), '你好，电脑 A');
assert.strictEqual(zh.t('missing'), 'English fallback');
assert.strictEqual(zh.t('empty'), 'English empty');
assert.strictEqual(zh.t('Untranslated text'), 'Untranslated text');
assert.strictEqual(zh.t(0), '0', 'a fallback without variables still returns a string');
assert.strictEqual(zh.t('hello'), '你好，{name}');
assert.strictEqual(zh.t('hello', { name: '$& {name} <script>' }), '你好，$& {name} <script>');
assert.strictEqual(zh.t('{value}', { value: 0 }), '0');
assert.strictEqual(zh.t('{constructor}'), '{constructor}');
assert.strictEqual(zh.t('toString'), 'toString');
assert.strictEqual(I18n.create('en', catalogs).t('hello', { name: 'PC' }), 'Hello PC');
assert.strictEqual(I18n.create('unknown', catalogs).locale, 'en');

assert.strictEqual(I18n.savedLanguage('zh-TW'), 'zh-TW', 'the Traditional Chinese preference is kept');
assert.strictEqual(I18n.savedLanguage('zh-tw'), '', 'saved preferences are exact');


const en = require('../lang/en.js');
assert.ok(Object.keys(en).length > 50, 'the first pages have real translations');
const placeholders = (s) => (s.match(/\{\w+\}|%(?:\d+\$)?[@dsif]/g) || []).sort();
// A catalog may translate UI strings before en.js lists them, but only the
// exact keys recorded here: an unlisted extra fails, and a recorded key that
// is not an extra of that catalog fails too, so it is added on purpose with
// its translation reviewed and removed once it is no longer extra.
const extraKeyAllowlist = require('./i18n-extra-keys.json');
const unlistedExtraKeys = (locale, keys) => {
  const allowed = new Set(extraKeyAllowlist[locale] || []);
  return keys.filter((key) => !allowed.has(key));
};
const staleAllowlistKeys = (locale, keys) => {
  const extras = new Set(keys);
  return (extraKeyAllowlist[locale] || []).filter((key) => !extras.has(key));
};
for (const locale of I18n.LANGUAGES.filter((l) => l !== 'en')) {
  const catalog = require(`../lang/${locale}.js`);
  const extraKeys = Object.keys(catalog).filter((key) => !Object.hasOwn(en, key));
  assert.deepStrictEqual(unlistedExtraKeys(locale, extraKeys), [], `${locale} has no unlisted extra keys`);
  assert.deepStrictEqual(staleAllowlistKeys(locale, extraKeys), [], `${locale} allowlist has no stale entries`);
  for (const [key, text] of Object.entries(en)) {
    assert.ok(typeof catalog[key] === 'string' && catalog[key].trim(), `${locale} translation for ${key}`);
    assert.deepStrictEqual(placeholders(catalog[key]), placeholders(text), `${locale} placeholders for ${key}`);
  }
  for (const key of extraKeys) {
    assert.ok(typeof catalog[key] === 'string' && catalog[key].trim(), `${locale} translation for ${key}`);
    assert.deepStrictEqual(placeholders(catalog[key]), placeholders(key), `${locale} placeholders for ${key}`);
  }
}
// The guard is not vacuous: a key outside the allowlist is refused, a stale
// allowlist entry is refused, and a catalog with no allowlist entry allows no
// extra at all and has no stale entry.
assert.deepStrictEqual(unlistedExtraKeys('zh-TW', ['A key nobody listed']), ['A key nobody listed']);
assert.deepStrictEqual(unlistedExtraKeys('de', ['A key nobody listed']), ['A key nobody listed']);
const zhTWAllowlist = extraKeyAllowlist['zh-TW'];
assert.ok(zhTWAllowlist.length > 0, 'zh-TW has allowlisted extra keys');
assert.deepStrictEqual(staleAllowlistKeys('zh-TW', zhTWAllowlist.slice(1)), [zhTWAllowlist[0]]);
assert.deepStrictEqual(staleAllowlistKeys('de', []), []);

const browser = vm.createContext({});
for (const name of [...I18n.LANGUAGES.map((l) => `lang/${l}.js`), 'i18n.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), browser);
}
for (const locale of I18n.LANGUAGES.filter((l) => l !== 'en')) {
  assert.strictEqual(browser.TwinDeskI18n.create(locale).t('Settings'), I18n.create(locale).t('Settings'), `${locale} loads in a browser`);
  assert.notStrictEqual(I18n.create(locale).t('Settings'), 'Settings', `${locale} translates Settings`);
}
assert.strictEqual(I18n.create('pt-BR').t('Connected to {name}', { name: 'PC {me} $&' }), 'Conectado a PC {me} $&');
assert.strictEqual(I18n.create('zh-TW').t('Connected to {name}', { name: 'PC {me} $&' }), '已連線到 PC {me} $&');
const ptBR = I18n.create('pt-BR');
assert.strictEqual(ptBR.t('Signed in'), 'Com sessão iniciada');
assert.strictEqual(ptBR.t('Remote unlock'), 'Desbloqueio remoto');
assert.strictEqual(ptBR.t('{computer} can unlock this computer', { computer: 'PC' }), 'PC pode desbloquear este computador');

// A translated sentence may already contain literal braces supplied by a device or clipboard.
const kitWindow = { MacShareProtocol: require('../protocol.js') };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../mac/control.js'), 'utf8'), {
  window: kitWindow, I18n: I18n.create('zh-CN'),
  document: { createElement: () => ({ dataset: {}, append() {}, setAttribute() {}, classList: { add() {} } }) },
});
kitWindow.UI.state = { device: { name: 'Local' }, peer: { name: 'Peer', os: 'win' } };
const literal = kitWindow.UI.row('Work {me}', 'literal {name}', [], { literal: true });
assert.strictEqual(literal.label.textContent, 'Work {me}');
assert.strictEqual(literal.hint.textContent, 'literal {name}');
assert.strictEqual(literal.label.dataset.peer, undefined);
literal.setHint('C:\\{me}\\Downloads');
assert.strictEqual(literal.hint.textContent, 'C:\\{me}\\Downloads');
const note = kitWindow.UI.note('warn', 'Work {me}', { literal: true });
assert.strictEqual(note.textContent, 'Work {me}');
note.set('Problem with {name} $&');
assert.strictEqual(note.textContent, 'Problem with {name} $&');
assert.strictEqual(kitWindow.UI.monitorLabel('Built-in screen, 1920 × 1080 (main)'), '内置屏幕, 1920 × 1080（主屏幕）');
assert.strictEqual(kitWindow.UI.monitorLabel('Monitor 2, 2560 × 1440'), '显示器 2, 2560 × 1440');
assert.strictEqual(kitWindow.UI.monitorLabel('Dell $& {name}, 1920 × 1080 (main)'), 'Dell $& {name}, 1920 × 1080（主屏幕）');
console.log(`i18n: language selection, fallback, interpolation and ${Object.keys(en).length} catalog entries passed`);
