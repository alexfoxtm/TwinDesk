// TwinDesk — GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { create } = require('../i18n');

const root = path.join(__dirname, '../..');
const entries = ['mac/control.html', 'mac/mesh/control.html', 'windows/app.html',
  'windows/mesh/app.html', 'linux/app.html', 'linux/mesh/app.html'];
const I18n = create('zh-CN');
const t = I18n.t;
const me = 'Studio {name} $&';
const peer = { os: 'win', name: 'Desk {me} $&' };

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
  const def = { ...UI.tabs.find((tab) => tab.id === (mac ? 'share' : 'pc-mac')), build() {} };
  const offline = mac ? { macName: me, paired: [peer] } : { device: { name: me }, peer, link: { state: 'idle' } };
  const online = mac ? { ...offline, client: peer } : { ...offline, link: { state: 'connected' } };
  return { UI, ctx, def, mac, mesh, offline, online, pages, source };
}

test('A device named {me} keeps its name in the Windows and Linux Files row label', () => {
  for (const entry of entries.filter((name) => !name.startsWith('mac/'))) {
    const { UI, ctx, source } = renderer(entry);
    vm.runInContext(source(/(^|\/)ui-web\.js$/), ctx);
    const def = UI.tabs.find((tab) => tab.id === 'wd-files');
    const page = UI.el('section');
    const render = def.build(page, page);
    UI.webDev = 'w1';
    render({ web: { cfg: {}, devices: [{ id: 'w1', name: '{me}', online: true, allow: {} }] } });
    UI.fillTree(page); // what windows/app.js and linux/app.js run after a page's render
    const expected = t('Receive files from {name}', { name: '{me}' });
    assert.notEqual(expected, 'Receive files from {me}', entry + ' has a Chinese label');
    const [label] = page.querySelectorAll('span').filter((span) => span.className === 'label'
      && span.textContent.startsWith(expected.split('{me}')[0])
      && span.textContent.endsWith(expected.split('{me}')[1]));
    assert.ok(label, entry + ': the Files row label is rendered');
    assert.equal(label.textContent, expected, entry);
    assert.ok(label.textContent.includes('{me}'), entry);
    const row = label.parentElement.parentElement;
    assert.equal(row.className, 'row', entry);
    assert.ok(!('literal' in row.dataset), entry + ': the row itself stays unmarked');
    assert.ok('literal' in label.dataset, entry + ': the label carries the mark');
    assert.ok(!('peer' in label.dataset), entry);
  }
});
