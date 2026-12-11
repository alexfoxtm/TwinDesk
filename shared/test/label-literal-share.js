// TwinDesk — GPL-3.0, see LICENSE.
// A web device's Share screen page on Windows and Linux: the control row's label carries the
// device's own name, so UI.fillTree (what windows/app.js and linux/app.js run after a page's render)
// must leave a {me} in that name as text. Run: node shared/test/label-literal-share.js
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

// The part of the DOM the kits' row, card, switch, select and fillTree use.
class Text {
  constructor(value) { this.nodeValue = String(value); this.parentElement = null; }
}

const camel = (name) => name.replace(/-(\w)/g, (m, c) => c.toUpperCase());

class Element {
  constructor(tag) {
    this.tagName = tag;
    this.dataset = {};
    this.attrs = {};
    this.childNodes = [];
    this.className = '';
    this.hidden = false;
    const names = () => this.className.split(/\s+/).filter(Boolean);
    this.classList = {
      contains: (name) => names().includes(name),
      add: (...add) => { this.className = [...new Set([...names(), ...add])].join(' '); },
      remove: (...drop) => { this.className = names().filter((name) => !drop.includes(name)).join(' '); },
      toggle: (name, on = !names().includes(name)) => { this.classList[on ? 'add' : 'remove'](name); return on; },
    };
  }

  get children() { return this.childNodes.filter((node) => node instanceof Element); }
  get options() { return this.children.filter((node) => node.tagName === 'option'); }

  append(...nodes) {
    for (const item of nodes) {
      const node = item instanceof Element || item instanceof Text ? item : new Text(item);
      node.parentElement = this;
      this.childNodes.push(node);
    }
  }

  prepend(...nodes) {
    const rest = this.childNodes;
    this.childNodes = [];
    this.append(...nodes);
    this.childNodes.push(...rest);
  }

  replaceChildren(...nodes) {
    this.childNodes = [];
    this.append(...nodes);
  }

  get textContent() {
    return this.childNodes.map((node) => (node instanceof Text ? node.nodeValue : node.textContent)).join('');
  }

  set textContent(value) {
    this.childNodes = [];
    if (value != null && value !== '') this.append(new Text(value));
  }

  setAttribute(name, value) {
    if (name.startsWith('data-')) this.dataset[camel(name.slice(5))] = String(value);
    else this.attrs[name] = String(value);
  }

  getAttribute(name) {
    if (name.startsWith('data-')) return this.dataset[camel(name.slice(5))] ?? null;
    return this.attrs[name] ?? (typeof this[name] === 'string' && name === 'title' ? this[name] : null);
  }

  hasAttribute(name) { return this.getAttribute(name) != null; }

  matches(selectors) {
    return selectors.split(',').map((selector) => selector.trim()).some((selector) => {
      let m;
      if (/^[a-z][a-z0-9]*$/.test(selector)) return this.tagName === selector;
      if ((m = /^\.([\w-]+)$/.exec(selector))) return this.classList.contains(m[1]);
      if ((m = /^\[([\w-]+)\]$/.exec(selector))) return this.hasAttribute(m[1]);
      if ((m = /^\[([\w-]+)\*="([^"]*)"\]$/.exec(selector))) return (this.getAttribute(m[1]) || '').includes(m[2]);
      throw new Error('label-literal-share.js: selector not modelled: ' + selector);
    });
  }

  closest(selectors) {
    return this.matches(selectors) ? this : this.parentElement ? this.parentElement.closest(selectors) : null;
  }

  querySelectorAll(selectors) {
    return this.children.flatMap((child) => [
      ...(child.matches(selectors) ? [child] : []), ...child.querySelectorAll(selectors),
    ]);
  }

  querySelector(selectors) { return this.querySelectorAll(selectors)[0] || null; }

  addEventListener() {}
}

function texts(node) {
  return node.childNodes.flatMap((child) => (child instanceof Text ? [child] : texts(child)));
}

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
  const body = new Element('body');
  const document = {
    body,
    hidden: false,
    activeElement: null,
    createElement: (tag) => new Element(tag),
    createElementNS: (ns, tag) => new Element(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createTreeWalker(top, filter) {
      assert.equal(filter, 4, 'fillTree walks text nodes');
      const found = texts(top).values();
      return { nextNode: () => found.next().value || null };
    },
  };
  const window = { I18n, MacShareProtocol: require('../protocol'), addEventListener() {} };
  const ctx = vm.createContext({ window, document, I18n, console, setTimeout, clearTimeout,
    location: { pathname: '/' + entry }, NodeFilter: { SHOW_TEXT: 4 },
    FeatureArt: { FREE: [], has: () => false } });
  vm.runInContext(source(/^ui-kit\.js$/), ctx, { filename: entry + ' ui-kit.js' });
  vm.runInContext(source(/(^|\/)ui-web\.js$/), ctx, { filename: 'shared/ui-web.js' });
  return window.UI;
}

for (const entry of entries) {
  const UI = kit(entry);
  const def = UI.tabs.find((tab) => tab.id === 'wd-share');
  assert.ok(def, entry + ': the Share screen page of a web device');
  const page = UI.el('section');
  const render = def.build(page, page);
  const state = { device: { name: computer }, web: { cfg: {}, devices: [{ id: 'w1', name: device, allow: {} }] } };
  UI.state = state; // this computer's name: what {me} fills with
  UI.webDev = 'w1';
  assert.equal(UI.fill('{me}'), computer, entry + ': {me} is this computer');

  const expected = t('Allow {name} to control this computer', { name: device });
  const expectedHint = t('Mouse, keyboard and pen from {name}’s screen viewer, and the Remote page.', { name: device });
  // A state push renders again and the shell fills again: the name holds each time.
  for (const pass of ['first render', 'second render']) {
    const at = `${entry}, ${pass}`;
    render(state);
    UI.fillTree(page); // what windows/app.js and linux/app.js run after a page's render

    const [screenRow, , controlRow] = page.querySelectorAll('.row'); // the Share screen card: view, extend, control
    const label = controlRow.label;
    assert.equal(controlRow.hint.textContent, expectedHint, at + ': the control row');
    assert.ok(controlRow.hint.textContent.includes(device), `${at}: the hint names ${device}, got "${controlRow.hint.textContent}"`);
    assert.ok(label.textContent.includes(device), `${at}: the label keeps ${device}, got "${label.textContent}"`);
    assert.equal(label.textContent, expected, at);
    assert.ok('literal' in label.dataset, at + ': the label carries the mark');
    assert.ok(!('literal' in controlRow.dataset), at + ': the row itself stays unmarked');
    assert.ok(!('peer' in label.dataset), at + ': no template kept for a refill');
    assert.ok('literal' in controlRow.hint.dataset, at + ': the hint carries the mark');
    assert.ok(!('literal' in screenRow.dataset), at + ': the view row is unmarked too (label-literal-screen.js covers its label)');
    assert.equal(screenRow.label.textContent, t('Allow {name} to view this screen', { name: device }), at);
  }
}

console.log(`label-literal-share: ok (${entries.length} entries)`);
