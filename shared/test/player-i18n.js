// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/player-i18n.js: the player's text starts in the language from the query, and a later
// language change updates a bound node without touching the media session.
// Run with node shared/test/player-i18n.js.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// A stub TwinDeskI18n with the real shape: create(language) resolves a saved language or English,
// and savedLanguage refuses anything the app does not ship.
const LANGUAGES = ['en', 'de', 'es', 'he'];
const CATALOG = {
  en: { hello: 'Hello', bye: 'Bye {name}' },
  de: { hello: 'Hallo', bye: 'Tschüss {name}' },
  es: { hello: 'Hola', bye: 'Adiós {name}' },
  he: { hello: 'שלום', bye: 'להתראות {name}' },
};
const savedLanguage = (value) => (LANGUAGES.includes(value) ? value : '');
const TwinDeskI18n = {
  LANGUAGES,
  savedLanguage,
  create(language) {
    const locale = savedLanguage(language) || 'en';
    return {
      locale,
      dir: locale === 'he' ? 'rtl' : 'ltr',
      t(key, vars) {
        const text = CATALOG[locale][key] || CATALOG.en[key] || key;
        return String(text).replace(/\{(\w+)\}/g, (match, name) => (vars && name in vars ? String(vars[name]) : match));
      },
    };
  },
};

// The least DOM the player text module touches: attributes, text, and a document that has no
// marked-up elements of its own.
class Element {
  constructor() {
    this.attributes = new Map();
    this.textContent = '';
    this.lang = '';
    this.dir = '';
  }
  hasAttribute(name) { return this.attributes.has(name); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  matches() { return false; }
  querySelectorAll() { return []; }
}

// A tripwire: any attempt to start or stop a media session is recorded, so an empty record proves
// this test never did it.
const media = [];
const documentElement = new Element();
const sandbox = {
  URLSearchParams,
  console,
  document: { documentElement, querySelectorAll: () => [] },
  location: { search: '?language=de' },
  navigator: {
    mediaSession: {
      play: () => media.push('play'),
      pause: () => media.push('pause'),
      setActionHandler: (action) => media.push('handler:' + action),
    },
  },
  TwinDeskI18n,
  playerLanguage: { onChange: (fn) => { sandbox.change = fn; } },
};
sandbox.window = sandbox;

vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'player-i18n.js'), 'utf8'), sandbox, { filename: 'player-i18n.js' });
const PlayerI18n = sandbox.PlayerI18n;
assert.ok(PlayerI18n, 'the module publishes PlayerI18n');

assert.strictEqual(PlayerI18n.locale, 'de', 'the query language is the starting language');
assert.strictEqual(PlayerI18n.t('hello'), 'Hallo', 't() uses the query language');
assert.strictEqual(PlayerI18n.t('bye', { name: 'Ada' }), 'Tschüss Ada', 't() interpolates in that language');
assert.strictEqual(PlayerI18n.t('unknown key'), 'unknown key', 'an unknown key stays its own text');
assert.strictEqual(documentElement.lang, 'de');
assert.strictEqual(documentElement.dir, 'ltr');

const bound = new Element();
PlayerI18n.text(bound, 'hello');
assert.strictEqual(bound.textContent, 'Hallo', 'a bound node starts translated');
assert.deepStrictEqual(media, [], 'loading the player text starts no media session');

assert.strictEqual(typeof sandbox.change, 'function', 'the module subscribes to the player language channel');
sandbox.change('es');
assert.strictEqual(PlayerI18n.locale, 'es', 'a language change moves the locale');
assert.strictEqual(PlayerI18n.t('hello'), 'Hola');
assert.strictEqual(bound.textContent, 'Hola', 'a later language change updates the bound node');
assert.strictEqual(documentElement.lang, 'es');

sandbox.change('he');
assert.strictEqual(bound.textContent, 'שלום');
assert.strictEqual(documentElement.dir, 'rtl', 'a right-to-left language updates the document direction');

const literal = new Element();
PlayerI18n.literal(literal, 'fixed text');
sandbox.change('en');
assert.strictEqual(bound.textContent, 'Hello');
assert.strictEqual(literal.textContent, 'fixed text', 'a literal is not a binding and does not follow a change');

sandbox.change('fr');
assert.strictEqual(PlayerI18n.locale, 'en', 'a language the app does not ship is ignored');
assert.strictEqual(bound.textContent, 'Hello');

assert.deepStrictEqual(media, [], 'no media session was started or stopped');
console.log('player-i18n: query language, bound node updates and ignored languages passed');
