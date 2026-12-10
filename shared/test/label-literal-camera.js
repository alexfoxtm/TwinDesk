// TwinDesk — GPL-3.0, see LICENSE.
// A web device's own name in the Camera row title stays text on Windows and Linux (shared/ui-web.js
// 'wd-camera'): a device named {me} keeps {me} after UI.fillTree, which would otherwise write this
// computer's name there. The title label carries data-literal; the row itself does not.
// Run with: node shared/test/label-literal-camera.js
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { create } = require('../i18n');

const root = path.join(__dirname, '../..');
const entries = ['windows/app.html', 'windows/mesh/app.html', 'linux/app.html', 'linux/mesh/app.html'];
const I18n = create('en');
const t = I18n.t;
const computer = 'Desk';
const device = '{me}';

class Element {
  constructor(tag) {
    this.tag = tag;
    this.dataset = {};
    this.children = [];
    this.classList = { toggle() {}, add() {} };
  }

  append(...children) {
    for (const child of children) child.parentElement = this;
    this.children.push(...children);
  }

  setAttribute(key, value) {
    if (key === 'data-literal') this.dataset.literal = value;
  }

  matches(selector) {
    return selector === this.tag || (selector === '[data-literal]' && 'literal' in this.dataset);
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

// The kit, the look and ui-web.js of one Windows or Linux entry, as its app.html loads them.
function kit(entry) {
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
  const pages = new Element('main');
  const document = {
    body: pages,
    createElement: (tag) => new Element(tag),
    querySelector: () => null,
    querySelectorAll: (selector) => pages.querySelectorAll(selector),
    // Every span with text, as the text node UI.fillTree walks.
    createTreeWalker(from, filter) {
      assert.equal(filter, 4);
      const text = from.querySelectorAll('span').filter((el) => el.textContent).map((el) => {
        const node = { parentElement: el, get nodeValue() { return el.textContent; },
          set nodeValue(value) { el.textContent = value; } };
        el.childNodes = [node];
        return node;
      }).values();
      return { nextNode: () => text.next().value };
    },
  };
  const window = { I18n, MacShareProtocol: require('../protocol') };
  const ctx = vm.createContext({ window, document, I18n, console, t, tr: t,
    location: { pathname: '/' + entry }, FeatureArt: { FREE: [], has: () => false },
    NodeFilter: { SHOW_TEXT: 4 } });
  vm.runInContext(source(/^ui-kit\.js$/), ctx);
  vm.runInContext(source(/\/ui-look\.js$/), ctx);
  vm.runInContext(source(/(^|\/)ui-web\.js$/), ctx);
  return window.UI;
}

for (const entry of entries) {
  const UI = kit(entry);
  UI.api = {};
  UI.state = { device: { name: computer } }; // what UI.fill writes for {me}
  assert.equal(UI.fill('{me}'), computer, entry + ': {me} is this computer’s name');
  const def = UI.tabs.find((tab) => tab.id === 'wd-camera');
  assert.ok(def, entry + ' has the Camera page');
  const page = UI.el('section');
  const render = def.build(page, page);
  UI.webDev = 'w1';
  render({ web: { cfg: {}, devices: [{ id: 'w1', name: device, allow: {} }] } });
  UI.fillTree(page); // what windows/app.js and linux/app.js run after a page's render
  // The row that holds the camera switch.
  const rows = page.querySelectorAll('div').filter((div) => div.className === 'row'
    && div.querySelectorAll('input').length === 1);
  assert.equal(rows.length, 1, entry + ': one row holds the camera switch');
  const [row] = rows;
  const [title] = row.querySelectorAll('span').filter((span) => span.className === 'label');
  assert.equal(title, row.label, entry);
  assert.equal(title.textContent, t('Use {name}’s camera on this computer', { name: device }), entry);
  assert.ok(title.textContent.includes(device), entry + ': the title keeps {me}');
  assert.ok(!title.textContent.includes(computer), entry + ': the title does not name this computer');
  assert.ok('literal' in title.dataset, entry + ': the title label carries the mark');
  assert.ok(!('literal' in row.dataset), entry + ': the row itself stays unmarked');
}

console.log('label-literal-camera: ok');
