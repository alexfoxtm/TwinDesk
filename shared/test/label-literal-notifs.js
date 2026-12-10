// TwinDesk — GPL-3.0, see LICENSE.
// Notifications page: the send hint names the device, so a device named {me} must keep its
// name as text after UI.fillTree. The mark belongs on the hint, not the whole row: the row's
// label has no device name, and a row-wide mark would hide the rest of the row from filling.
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

test('A device named {me} keeps its name in the Windows and Linux notification send hint', () => {
  const template = 'Notifications appear on {name}’s Notifications page, and as alerts when TwinDesk Web is in the background. {name} chooses which kinds it is alerted for.';
  for (const entry of entries) {
    const { UI, ctx, source } = renderer(entry);
    vm.runInContext(source(/(^|\/)ui-web\.js$/), ctx);
    const def = UI.tabs.find((tab) => tab.id === 'wd-notifications');
    assert.ok(def, entry + ': the Notifications page');
    const page = UI.el('section');
    const render = def.build(page, page);
    UI.webDev = 'w1';
    UI.state = { device: { name: 'Desk' } };
    render({ web: { cfg: {}, devices: [{ id: 'w1', name: '{me}', online: true, allow: {} }] } });
    UI.fillTree(page); // what windows/app.js and linux/app.js run after a page's render
    const expected = t(template, { name: '{me}' });
    assert.notEqual(expected, t(template, { name: 'Desk' }), entry + ' has a Chinese hint');
    const hints = page.querySelectorAll('span').filter((span) => span.className === 'hint');
    const hint = hints.find((span) => span.textContent.includes('{me}')
      && span.textContent.startsWith(expected.split('{me}')[0]));
    assert.ok(hint, entry + ': the send hint is rendered');
    assert.equal(hint.textContent, expected, entry);
    assert.ok('literal' in hint.dataset, entry + ': the hint carries the mark');
    const row = hint.parentElement.parentElement;
    assert.equal(row.className, 'row', entry);
    assert.ok(!('literal' in row.dataset), entry + ': the send row itself stays unmarked');
  }
});
