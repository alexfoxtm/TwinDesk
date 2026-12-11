// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web Send screen, rendered with a disposable DOM. Run with node shared/test/web-send.js.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { webcrypto } = require('node:crypto');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../../web/app.js'), 'utf8');
const start = app.indexOf('  // ---------------------------------------------------------------- start\n');
assert.ok(start > 0, 'run the app definitions without starting pairing or network services');

class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.style = {};
    this.classList = { add() {}, toggle() {} };
  }

  get textContent() { return this.children.map((n) => n instanceof Element ? n.textContent : String(n)).join(''); }
  set textContent(value) { this.children = [value]; }

  setAttribute(key, value) { this[key] = value; }
  append(...nodes) { this.children.push(...nodes.filter((n) => n != null)); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }

  *walk() {
    yield this;
    for (const child of this.children) if (child instanceof Element) yield* child.walk();
  }
}

function render(userAgent, secure = true) {
  const document = {
    documentElement: new Element('html'),
    body: new Element('body'),
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
    addEventListener() {},
  };
  const page = new Element('div');
  vm.runInNewContext(app.slice(0, start) + '  BUILD.send(page)();\n})();', {
    document, page, URLSearchParams, crypto: webcrypto,
    navigator: { userAgent, mediaDevices: secure ? { getDisplayMedia() {} } : undefined },
    window: { isSecureContext: secure },
    location: new URL(secure ? 'https://localhost' : 'http://localhost'),
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    setInterval() {},
    fetch: async () => { throw new Error('offline'); },
  }, { filename: 'web/app.js' });
  return [...page.walk()];
}

const install = 'Install TwinDesk on this computer';
for (const agent of ['Windows NT 10.0', 'X11; Linux x86_64', 'X11; CrOS x86_64', 'X11; FreeBSD']) {
  for (const secure of [true, false]) {
    const els = render(agent, secure);
    assert.ok(els.some((el) => el.textContent === (secure ? 'Start presenting' : 'Set Up Secure Connection')), agent);
    assert.ok(!els.some((el) => el.textContent === install || el.textContent === 'Download TwinDesk'), agent);
  }
}

const mac = render('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
assert.ok(mac.some((el) => el.textContent === install));
assert.ok(mac.some((el) => el.tag === 'a' && el.href === 'https://github.com/alexfoxtm/TwinDesk/releases'));
assert.ok(mac.some((el) => el.textContent === 'Start presenting'));

const android = render('Mozilla/5.0 (Linux; Android 17; Galaxy)');
assert.ok(android.some((el) => el.textContent === 'TwinDesk for Android'));
assert.ok(android.some((el) => el.textContent === 'Start presenting'));
const ipad = render('Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X)');
assert.ok(ipad.some((el) => el.textContent.startsWith('AirPlay to ')));
assert.ok(!ipad.some((el) => el.textContent === install));

console.log('web-send: browser presentation and supported native offers');
