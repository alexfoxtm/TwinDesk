// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE. Renderer-only: no native permission or update calls.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const I18n = require('../i18n.js');

function render(locale) {
  const nodes = [], tabs = {}, calls = [];
  const t = (key, vars) => (key === 'mac.accessibility' ? locale === 'en' ? 'Accessibility' : '辅助功能' : locale === 'en' ? key : '译:' + key).replace(/\{(\w+)\}/g, (m, k) => vars && Object.hasOwn(vars, k) ? String(vars[k]) : m);
  function el(tag, options = {}, children = []) {
    const node = { tag, ...options, textContent: options.text || '', children: [...children], attrs: { ...(options.attrs || {}) },
      append(...items) { this.children.push(...items); }, prepend(...items) { this.children.unshift(...items); },
      classList: { toggle() {} }, querySelector() { return this; },
      setAttribute(key, value) { this.attrs[key] = value; } };
    nodes.push(node);
    return node;
  }
  const ui = {
    el, api: new Proxy({}, { get: (_, key) => (...args) => calls.push([key, ...args]) }),
    tab(def) { tabs[def.id] = def; },
    row(label, hint = '', controls = [], options = {}) {
      const row = el('row', { label, hint, options }, controls);
      row.setHint = (value) => { row.hint = value; };
      return row;
    },
    card: (label, children) => el('card', { label }, children),
    button: (label, click) => el('button', { label, click }),
    // the real UI.switch returns { el, set, disable }, and what it shows is its input's checked
    switch: (change, options) => ({ change, ...options, el: { checked: false }, get value() { return this.el.checked; },
      set(value) { this.el.checked = !!value; }, disable() {} }),
    select: (options, change) => {
      const node = el('select', { options, change, set(value) { this.value = value; } });
      node.el = node; // the real UI.select returns { el, set, options }
      return node;
    },
    segmented: (options, change) => ({ el: el('segmented', { options, change }), set(value) { this.value = value; } }),
    feedback: () => ({ card: el('card'), render() {} }),
    mediaControlsRow: () => ({ el: el('media'), update() {} }),
    enginesRows: () => ({ rows: [], update() {} }), // shared/ui-engines.js
    // shared/ui-look.js
    styleRow: () => Object.assign(el('row'), { render() {} }),
    themeRow: () => Object.assign(el('row'), { render() {} }),
    accentRow: () => Object.assign(el('row'), { render() {} }),
    fontRow: () => Object.assign(el('row'), { render() {} }),
    bigTextRow: () => Object.assign(el('row'), { render() {} }),
    sections: (cards) => {
      assert.ok(cards.every(Boolean), 'section navigation needs a card for every entry');
      return Object.assign(el('sections', {}, cards), { spy() {} });
    },
  };
  const ids = { content: el('content'), pages: el('pages') };
  const context = { UI: ui, I18n: { locale, t }, window: {}, document: { body: el('body'), getElementById: (id) => ids[id] } };
  for (const name of ['general', 'about', 'setup']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../mac/ui-' + name + '.js'), 'utf8'), context);
  }
  const generalBody = el('general');
  const general = tabs.general.build(generalBody), about = tabs.about.build(el('about'));
  const s = { permissions: { screen: 'granted', accessibility: true, inputMonitoring: true }, ui: {},
    net: { ble: true, blePc: true, radio: 'unauthorized' }, wake: {}, helper: { running: true }, macName: 'Allowed {name} $&',
    about: { app: { name: 'Native {name}', version: '1.2.3', thanks: 'Allowed {name}' }, pc: { cpu: 'CPU {name}', cores: 8 } },
    updates: { available: true, skipped: true, latest: '2.0', current: '1.2.3', download: { name: 'Allowed {name} $&.dmg' } } };
  general(s); about(s); ui.setup.render(s);
  const translated = (text) => t(text);
  const proximityLock = nodes.find((n) => n.tag === 'row' && n.label === translated('Lock Mac when the phone disconnects'));
  general({ ...s, app: {} });
  assert.strictEqual(proximityLock.children[0].value, false);
  proximityLock.children[0].change(true);
  assert.deepStrictEqual(calls.at(-1), ['setProximityLock', true]);
  general({ ...s, app: { proximityLock: true } });
  assert.strictEqual(proximityLock.children[0].value, true);
  const selectors = nodes.filter((n) => n.tag === 'select' && n.options.some((o) => o.value === 'en')); // the language pickers (Advanced has the input protocol's)
  assert.strictEqual(selectors.length, 2, 'General and Setup both expose the language selector');
  for (const selector of selectors) {
    assert.strictEqual(selector.value, locale);
    assert.deepStrictEqual(Array.from(selector.options, (o) => o.label), ['🇬🇧 English', '🇨🇳 简体中文', '繁體中文', '🇷🇺 Русский', '🇹🇷 Türkçe', '🇧🇷 Português (Brasil)', '🇩🇪 Deutsch', '🇪🇸 Español', '🇮🇱 עברית', '🇮🇳 ਪੰਜਾਬੀ']);
    selector.change(locale === 'en' ? 'zh-CN' : 'en');
  }
  assert.strictEqual(calls.filter(([key]) => key === 'setLanguage').length, 2);
  // Each unnamed General select is named by the row label it already shows.
  const flat = (node) => [node, ...(node.children || []).filter(Boolean).flatMap(flat)];
  const generalNodes = flat(generalBody);
  const generalLanguage = generalNodes.find((n) => n.tag === 'select' && n.options.some((o) => o.value === 'en'));
  assert.ok(generalLanguage, 'General draws the language picker');
  assert.strictEqual(generalLanguage.attrs['aria-label'], t('Language'));
  const protocol = generalNodes.find((n) => n.tag === 'select' && n.options.some((o) => o.value === 'udp'));
  assert.ok(protocol, 'General draws the input protocol picker');
  assert.strictEqual(protocol.attrs['aria-label'], t('Input protocol'));
  // Startup's Keep the display awake radiogroup is named by the row label it already shows.
  const awake = generalNodes.find((n) => n.tag === 'segmented' && n.options.some((o) => o.value === 'always'));
  assert.ok(awake, 'General draws the keep-awake segmented group');
  assert.strictEqual(awake.attrs['aria-label'], t('Keep the display awake'));
  assert.ok(nodes.some((n) => n.label === translated('Screen Recording')));
  assert.strictEqual(nodes.filter((n) => n.tag === 'row' && n.label === t('mac.accessibility')).length, 2, 'both macOS permission lists use the contextual Accessibility label');
  assert.ok(nodes.some((n) => n.textContent === translated('Allowed by Accessibility')));
  const setupPage = nodes.find((n) => n.class === 'setup-page');
  assert.ok(setupPage.children.some((n) => n.textContent === translated('When System Settings opens, turn on the switch for TwinDesk Fork.')));
  const restartHint = setupPage.children.find((n) => n.textContent === translated('If you’ve enabled access in System Settings and it still shows as missing, restart TwinDesk.'));
  const [setupNetwork, generalNetwork] = nodes.filter((n) => n.tag === 'row' && n.label === translated('Local Network'));
  assert.strictEqual(setupNetwork.hidden, true);
  assert.strictEqual(generalNetwork.hidden, true);
  for (const [screen, expected] of [['denied', 'Not allowed'], ['unknown', 'Unknown'], ['granted', 'Allowed']]) {
    general({ ...s, permissions: { ...s.permissions, screen } });
    assert.ok(nodes.some((n) => n.textContent === translated(expected)), 'permission status is translated: ' + expected);
  }
  const screenButton = nodes.filter((n) => n.tag === 'row' && n.label === translated('Screen Recording'))
    .flatMap((row) => row.children).find((n) => n.tag === 'button' && n.label === translated('Open'));
  screenButton.click();
  assert.deepStrictEqual(calls.at(-1), ['openSettings', 'screen'], 'granted permission still opens Settings');
  general({ ...s, permissions: { ...s.permissions, screen: 'denied' } });
  screenButton.click();
  assert.deepStrictEqual(calls.at(-1), ['allowPermission', 'screen'], 'missing permission requests access');
  const location = nodes.find((n) => n.tag === 'row' && n.label === translated('Location'));
  general({ ...s, permissions: { ...s.permissions, location: 'notDetermined', locationPending: true } });
  assert.strictEqual(location.children[0].className, 'pill muted');
  assert.strictEqual(location.children[0].textContent, t('Waiting for {name}…', { name: 'macOS' }));
  assert.strictEqual(location.children[1].disabled, true);
  general({ ...s, permissions: { ...s.permissions, location: 'granted', locationPending: false } });
  assert.strictEqual(location.children[0].className, 'pill good');
  assert.strictEqual(location.children[1].disabled, false);
  assert.strictEqual(ui.setup.render(s), false, 'Setup closes after permissions are granted');
  const denied = { ...s, permissions: { screen: 'denied', accessibility: false, inputMonitoring: false } };
  assert.strictEqual(ui.setup.render(denied), true);
  nodes.find((n) => n.label === translated('Skip for now')).click();
  assert.ok(calls.some(([key, value]) => key === 'skipSetup' && value === 'screen,accessibility,inputMonitoring'));
  assert.strictEqual(ui.setup.render({ ...denied, ui: { setupSkipped: 'screen,accessibility,inputMonitoring' } }), false);
  assert.ok(nodes.some((n) => n.hint === translated('Allow TwinDesk in System Settings › Privacy & Security › Bluetooth')));
  assert.ok(nodes.some((n) => n.textContent === t('{version} is available (skipped)', { version: '2.0' })));
  assert.ok(nodes.some((n) => (n.hint || '').includes('Allowed {name} $&.dmg')), 'download filename stays literal');
  assert.ok(nodes.some((n) => n.textContent === s.macName && n.attrs['data-literal'] === ''), 'computer name is marked literal');
  const updateRow = nodes.find((n) => n.label === 'TwinDesk');
  assert.strictEqual(updateRow.options.literal, true, 'interpolated update text is not expanded again');
  const error = 'Native diagnostic {name} $&';
  about({ ...s, updates: { error } });
  assert.strictEqual(updateRow.hint, t('Couldn’t check: {error}', { error }));
  const blocked = { ...s, discovery: { localNetwork: false, localNetworkWasBlocked: true } };
  assert.strictEqual(ui.setup.render(blocked), true);
  general(blocked);
  assert.strictEqual(setupNetwork.hidden, false);
  assert.strictEqual(generalNetwork.hidden, false);
  assert.strictEqual(tabs.general.badge(blocked), '!');
  generalNetwork.children[1].click();
  assert.deepStrictEqual(calls.at(-1), ['allowPermission', 'localNetwork']);
  const recovered = { ...blocked, discovery: { localNetwork: true, localNetworkWasBlocked: true } };
  assert.strictEqual(ui.setup.render(recovered), false);
  general(recovered);
  assert.strictEqual(generalNetwork.children[0].className, 'pill good');
  assert.strictEqual(tabs.general.badge(recovered), '');

  ui.setup.render({ ...denied, permissions: { ...denied.permissions, inputMonitoring: null } });
  const setupInput = nodes.find((n) => n.tag === 'row' && n.label === translated('Input Monitoring'));
  assert.strictEqual(setupInput.children[0].textContent, translated('Unknown'));
  assert.strictEqual(restartHint.hidden, false);
  assert.strictEqual(ui.setup.render({ ...denied, ui: { setupDone: true } }), false);
  const allow = nodes.find((n) => n.label === translated('Allow'));
  allow.click();
  assert.ok(calls.some(([key, value]) => key === 'allowPermission' && value === 'screen'));

  // shared/ui-look.js's font picker (stubbed above) is named by its row label too. Its own small
  // context keeps these nodes out of the General page's.
  const lookEl = (tag, options = {}, children = []) => {
    const node = { tag, ...options, attrs: {}, children: [...children],
      append(...items) { this.children.push(...items); }, setAttribute(key, value) { this.attrs[key] = value; } };
    return node;
  };
  const lookUI = {
    el: lookEl,
    row: (label, hint = '', controls = []) => lookEl('row', { label, hint }, controls),
    select: (options, change) => {
      const node = lookEl('select', { options, change, set(value) { this.value = value; } });
      node.el = node;
      return node;
    },
    segmented: (options, change) => {
      const node = lookEl('segmented', { options, change });
      return { el: node, set(value) { this.value = value; } }; // the real UI.segmented returns { el, set, disable }
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../shared/ui-look.js'), 'utf8'),
    { UI: lookUI, window: { I18n: { t } }, document: {} });
  const fontRow = lookUI.fontRow(() => {});
  assert.strictEqual(fontRow.children[0].attrs['aria-label'], t('App font'));
  // Appearance's Style and Theme radiogroups are named by the row label they already show.
  const styleRow = lookUI.styleRow(() => {}), themeRow = lookUI.themeRow(() => {});
  assert.strictEqual(styleRow.children[0].attrs['aria-label'], t('Style'));
  assert.strictEqual(themeRow.children[0].attrs['aria-label'], t('Theme'));
}
render('en');
render('zh-CN');
// The stub `t` above cannot catch a catalog entry left in English: the real Traditional
// Chinese catalog must name the App font row.
assert.strictEqual(I18n.create('zh-TW').t('App font'), '應用程式字體');
console.log('i18n-mac-general: General/About/Setup translate both locales and preserve native/user values');
