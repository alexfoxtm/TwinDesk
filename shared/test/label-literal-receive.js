// TwinDesk — GPL-3.0, see LICENSE.
// Receive screen: a device named {me} keeps its name in the share row label after UI.fillTree.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { create } = require('../i18n');

const root = path.join(__dirname, '../..');
// Windows and Linux run UI.fillTree after a page's render; the Mac does not render ui-web.js pages.
const entries = ['windows/app.html', 'windows/mesh/app.html', 'linux/app.html', 'linux/mesh/app.html'];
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

  replaceChildren(...children) { // the select control fills its options this way
    this.children = [];
    this.append(...children);
  }

  addEventListener() {}

  get options() { return this.children.filter((child) => child.tag === 'option'); } // select.set reads it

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
  const mac = entry.startsWith('mac/');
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
  const UI = window.UI;
  UI.setup = { page: new Element('section'), render() {} };
  const shell = source(/(^|\/)(ui-start|app)\.js$/);
  const section = (pattern) => {
    const match = shell.match(pattern);
    assert.ok(match, `${entry} defines ${pattern}`);
    return match[0];
  };
  vm.runInContext([
    'const { el } = UI;',
    section(/^  const linked = .*$/m),
    section(/^  function buildPage\(def\) \{[\s\S]*?^  \}/m),
    mac ? '' : section(/^  let peerKey = ''[\s\S]*?^  \}/m),
    'let wasLinked = null;',
    section(/^  function render\(s\) \{[\s\S]*?^  \}/m),
  ].join('\n'), ctx);
  return { UI, ctx, source };
}

test('A device named {me} keeps its name in the Windows and Linux Receive screen share label', () => {
  for (const entry of entries) {
    const { UI, ctx, source } = renderer(entry);
    vm.runInContext(source(/(^|\/)ui-web\.js$/), ctx);
    const def = UI.tabs.find((tab) => tab.id === 'wd-receive');
    assert.ok(def, entry + ' defines the Receive screen page');
    const page = UI.el('section');
    const render = def.build(page, page);
    UI.webDev = 'w1';
    render({ web: { cfg: {}, devices: [{ id: 'w1', name: '{me}', allow: {} }] } });
    UI.fillTree(page); // what windows/app.js and linux/app.js run after a page's render
    const expected = t('Allow screen sharing from {name}', { name: '{me}' });
    assert.ok(expected.includes('{me}'), entry);
    const [label] = page.querySelectorAll('span').filter((span) => span.className === 'label'); // first card, first row
    assert.ok(label, entry + ': the share row label renders');
    assert.equal(label.textContent, expected, entry);
    assert.ok('literal' in label.dataset, entry + ': the label carries the mark');
    const row = label.parentElement.parentElement;
    assert.equal(row.className, 'row', entry);
    assert.ok(!('literal' in row.dataset), entry + ': the row itself stays unmarked');
    assert.ok(!('peer' in label.dataset), entry);
  }
});
