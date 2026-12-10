// TwinDesk — GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { create } = require('../i18n');

const root = path.join(__dirname, '../..');
const entries = ['windows/app.html', 'linux/app.html'];
const I18n = create('zh-CN');
const t = I18n.t;

class Element {
  constructor(tag) {
    this.tag = tag;
    this.dataset = {};
    this.children = [];
    this.classList = { toggle() {} };
  }

  append(...children) {
    for (const child of children) child.parentElement = this;
    this.children.push(...children);
  }

  setAttribute(key, value) {
    if (key === 'data-literal') this.dataset.literal = value;
  }

  matches(selector) {
    return selector === this.tag || selector === '#' + this.id
      || (selector === '[data-literal]' && 'literal' in this.dataset)
      || (selector === '[data-peer]' && 'peer' in this.dataset);
  }

  closest(selectors) {
    if (selectors.split(', ').some((selector) => this.matches(selector))) return this;
    return this.parentElement?.closest(selectors);
  }

  querySelectorAll(selector) {
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector),
    ]);
  }
}

function renderer(entry) {
  const html = fs.readFileSync(path.join(root, entry), 'utf8');
  const base = html.match(/<base href="([^"]+)"/)?.[1] || './';
  const dir = path.resolve(root, path.dirname(entry), base);
  const scripts = [...html.matchAll(/<script src="([^"]+)"(?: data-src="([^"]+)")?><\/script>/g)]
    .map(([, src, dataSrc]) => dataSrc || src);
  const source = (pattern) => {
    const file = scripts.find((script) => pattern.test(script));
    assert.ok(file, `${entry} loads ${pattern}`);
    return fs.readFileSync(path.join(dir, file), 'utf8');
  };
  const mesh = html.includes('class="mesh-pill"');
  const pages = new Element('main');
  const document = {
    body: pages,
    createElement: (tag) => new Element(tag),
    querySelector: () => mesh ? {} : null, // the shell's Mesh badge
    querySelectorAll: (selector) => pages.querySelectorAll(selector),
    createTreeWalker(root, filter) {
      assert.equal(filter, 4);
      const text = root.querySelectorAll('span').filter((el) => el.textContent).map((el) => {
        const node = { parentElement: el, get nodeValue() { return el.textContent; },
          set nodeValue(value) { el.textContent = value; } };
        el.childNodes = [node];
        return node;
      }).values();
      return { nextNode: () => text.next().value };
    },
  };
  const window = { I18n, MacShareProtocol: require('../protocol') };
  const ctx = vm.createContext({ window, document, I18n, console, pages, t, tr: t,
    location: { pathname: '/' + entry }, FeatureArt: { FREE: [], has: () => false },
    pageQueue: { add() {} }, views: new Map(), current: null, NodeFilter: { SHOW_TEXT: 4 },
    renderSidebar() {}, renderBanner() {}, renderNet() {}, selectionChanged() {},
  });
  vm.runInContext(source(/^(control|ui-kit)\.js$/), ctx);
  vm.runInContext(source(/\/ui-look\.js$/), ctx);
  vm.runInContext(source(/(^|\/)ui-(display|share)\.js$/), ctx);
  return { UI: window.UI, ctx, source };
}

test('A device named {me} keeps its name in the Windows and Linux remote control label', () => {
  for (const entry of entries) {
    const { UI, ctx, source } = renderer(entry);
    vm.runInContext(source(/(^|\/)ui-web\.js$/), ctx);
    const def = UI.tabs.find((tab) => tab.id === 'wd-remote');
    const page = UI.el('section');
    const render = def.build(page, page);
    UI.webDev = 'w1';
    render({ web: { cfg: {}, devices: [{ id: 'w1', name: '{me}', allow: {} }] } });
    UI.fillTree(page); // what windows/app.js and linux/app.js run after a page's render

    const hintText = t('Touchpad, keyboard and gamepad on {name}’s Remote page, and the pointer and keyboard in its screen viewer.', { name: '{me}' });
    const hint = page.querySelectorAll('span').find((span) => span.className === 'hint' && span.textContent === hintText);
    assert.ok(hint, entry + ': the remote control hint is on the page');
    const row = hint.parentElement.parentElement;
    assert.equal(row.className, 'row', entry);
    const label = row.querySelectorAll('span').find((span) => span.className === 'label');
    assert.ok(label, entry);
    assert.equal(label.textContent, t('Allow {name} to control this computer', { name: '{me}' }), entry);
    assert.ok('literal' in label.dataset, entry + ': the label carries the mark');
    assert.ok(!('peer' in label.dataset), entry);
    assert.ok(!('literal' in row.dataset), entry + ': the row itself stays unmarked');
  }
});
