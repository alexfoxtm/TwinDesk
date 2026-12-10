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
const macMeshDescription = 'Choose a Mac display and the device that should receive it.';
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

test('Share screen uses the localized computer name while disconnected in every desktop entry', () => {
  for (const entry of entries) {
    const { UI, ctx, def, mac, mesh, offline } = renderer(entry);
    ctx.render(offline);
    const view = mac ? ctx.buildPage(def) : UI.lazyView(def, ctx.buildPage, {});
    ctx.views.set(def.id, view);
    const page = view.page;
    if (mac) UI.names(offline, page); // root-scoped pass for a newly built page
    const [description] = page.querySelectorAll('p');
    const template = mac && mesh ? macMeshDescription
      : mesh ? 'Show {me}’s screens on your other devices.'
      : mac ? 'Use {me} as a second screen for {name}.' : 'See {me} in a window on the other computer.';
    assert.notEqual(t(template), template, entry + ' has a Chinese description');
    assert.equal(description.textContent, t(template, { me: '本机', name: t('the other device') }), entry);
  }
});

test('Connecting and disconnecting refresh peer text while preserving literal host and peer names', () => {
  for (const entry of entries) {
    const { UI, ctx, def, mac, offline, online, pages } = renderer(entry);
    const view = mac ? ctx.buildPage(def) : UI.lazyView(def, ctx.buildPage, {});
    ctx.views.set(def.id, view);
    const page = view.page;
    const [description] = page.querySelectorAll('p');
    const connection = UI.el('section', { id: 'page-connection' });
    const named = UI.el('p', { text: '{me} → {name}' });
    named.dataset.peer = '{me} → {name}';
    const literal = UI.el('p', { text: peer.name, attrs: { 'data-literal': '' } });
    literal.dataset.peer = peer.name;
    connection.append(named, literal);
    pages.append(connection);
    const localLabel = UI.el('span', { text: '{me}' });
    localLabel.dataset.peer = '{me}';
    page.append(localLabel);
    ctx.render(offline);
    assert.equal(localLabel.textContent, '本机', entry);
    const disconnectedText = description.textContent;
    ctx.render(online);
    assert.equal(localLabel.textContent, t('this device'), entry);
    if (entry === 'mac/mesh/control.html') {
      assert.equal(description.textContent, t(macMeshDescription), entry);
    } else {
      assert.ok(description.textContent.includes(t('this device')), entry);
    }
    assert.equal(named.textContent, `${me} → ${peer.name}`, entry);
    assert.equal(literal.textContent, peer.name, entry);
    if (!mac) {
      UI.fillTree(page); // the normal per-page pass runs after renderPeer
      assert.equal(view.headText.textContent, t('{device} on {host}', { device: me, host: peer.name }), entry);
    }
    ctx.render(offline);
    assert.equal(localLabel.textContent, '本机', entry);
    assert.equal(description.textContent, disconnectedText, entry);
  }
});

test('A device named {me} keeps its name in the Windows and Linux notifications row title', () => {
  for (const entry of entries.filter((name) => !name.startsWith('mac/'))) {
    const { UI, ctx, source } = renderer(entry);
    vm.runInContext(source(/(^|\/)ui-web\.js$/), ctx);
    const def = UI.tabs.find((tab) => tab.id === 'wd-notifications');
    const page = UI.el('section');
    const render = def.build(page, page);
    UI.webDev = 'w1';
    render({ web: { cfg: {}, devices: [{ id: 'w1', name: '{me}', notifs: true, allow: {} }] } });
    UI.fillTree(page); // what windows/app.js and linux/app.js run after a page's render
    const [title] = page.querySelectorAll('span').filter((span) => span.className === 'label'
      && span.parentElement.parentElement.querySelectorAll('input').length === 0);
    assert.equal(title.textContent, t('On {name}', { name: '{me}' }), entry);
    const row = title.parentElement.parentElement;
    assert.equal(row.className, 'row', entry);
    assert.ok(!('literal' in row.dataset), entry + ': the row itself stays unmarked');
    assert.ok('literal' in title.dataset, entry + ': the title label carries the mark');
    assert.ok(!('peer' in title.dataset), entry);
  }
});
