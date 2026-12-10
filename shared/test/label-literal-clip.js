// TwinDesk — GPL-3.0, see LICENSE.
// The Clipboard page names the device in two labels set after it is known. A device named {me}
// must keep its name as text: Windows and Linux run UI.fillTree after the render, and it
// rewrites {me} in anything that is not inside [data-literal]. Only the labels carry the mark;
// the rows stay unmarked so the rest of each row is still filled.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { create } = require('../i18n');

const root = path.join(__dirname, '../..');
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

  replaceChildren(...children) {
    this.children = [];
    this.append(...children);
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

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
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
    section(/^  let peerKey = ''[\s\S]*?^  \}/m),
    'let wasLinked = null;',
    section(/^  function render\(s\) \{[\s\S]*?^  \}/m),
  ].join('\n'), ctx);
  return { UI, ctx, source };
}

test('A device named {me} keeps its name in the Windows and Linux clipboard labels', () => {
  for (const entry of entries) {
    const { UI, ctx, source } = renderer(entry);
    vm.runInContext(source(/(^|\/)ui-web\.js$/), ctx);
    const def = UI.tabs.find((tab) => tab.id === 'wd-clipboard');
    assert.ok(def, entry + ': the Clipboard page');
    const page = UI.el('section');
    const render = def.build(page, page);
    UI.webDev = 'w1';
    UI.state = { device: { name: 'Desk' } };
    render({ web: { cfg: {}, devices: [{ id: 'w1', name: '{me}', allow: {} }] } });
    UI.fillTree(page); // what windows/app.js and linux/app.js run after a page's render
    const labels = page.querySelectorAll('span').filter((span) => span.className === 'label');
    const outTemplate = 'Send this computer’s clipboard to {name}';
    const inTemplate = 'Receive {name}’s clipboard';
    const named = (template, name) => t(template, { name });
    const find = (template) => labels.find((span) => [named(template, '{me}'), named(template, 'Desk')]
      .includes(span.textContent));
    const out = find(outTemplate);
    const inn = find(inTemplate);
    assert.ok(out, entry + ': the send label');
    assert.ok(inn, entry + ': the receive label');
    for (const [label, what] of [[out, 'send'], [inn, 'receive']]) {
      assert.ok(label.textContent.includes('{me}'), `${entry}: the ${what} label keeps {me}: ${label.textContent}`);
      assert.ok('literal' in label.dataset, `${entry}: the ${what} label carries the mark`);
      const row = label.parentElement.parentElement;
      assert.equal(row.className, 'row', entry);
      assert.ok(!('literal' in row.dataset), `${entry}: the ${what} row itself stays unmarked`);
    }
  }
});
