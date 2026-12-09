// TwinDesk — GPL-3.0, see LICENSE.
// Run with: node shared/test/calls-contact-search.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const elements = [];
const messages = new Map();
const noop = () => {};
const element = (tag, props = {}) => {
  const node = { tag, value: '', ...props, children: [], classList: { add: noop },
    setAttribute: noop, prepend: noop,
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
  };
  elements.push(node);
  return node;
};

let calls;
const window = { addEventListener: noop };
const context = vm.createContext({ window, clearTimeout: noop, setTimeout: (fn) => fn(),
  UI: {
    el: element, tab: (tab) => { calls = tab; }, hubTop: () => ({ el: element('div') }),
    button: () => element('button'), card: () => element('div'), row: (name) => element('div', { name }),
    select: () => ({ el: element('select') }), icon: noop, avatar: noop, switch: noop,
    hubOn: (type, handler) => messages.set(type, handler), onShown: noop, onDeviceChange: noop,
  },
});

const control = path.resolve(__dirname, '../../mac/control.html');
const html = fs.readFileSync(control, 'utf8');
for (const [, src] of html.matchAll(/data-src="([^"]*\/(?:contact-search|ui-calls)\.js)"/g)) {
  vm.runInContext(fs.readFileSync(path.resolve(path.dirname(control), src), 'utf8'), context, { filename: src });
}
calls.build(element('main'), {});
const search = elements.find((node) => node.tag === 'input' && node.type === 'search');
const results = elements.find((node) => node.class === 'hub-list hub-scroll');
const unread = '\u{3134A}';
messages.get('contacts')({ items: [
  { name: '李雷', numbers: [{ n: '555-1234' }] },
  { name: '王小明', numbers: [{ n: '867-0000' }] },
  { name: 'Alice', numbers: [{ n: '867-9999' }] },
  { name: unread, numbers: [{ n: '867-2222' }] },
] });

for (const [query, names] of [
  ['li', ['Alice', '李雷']], ['lilei', ['李雷']], ['li lei', ['李雷']], ['ll', ['李雷']],
  ['leili', []], ['zhang', []], ['wang', ['王小明']], ['wxm', ['王小明']], ['xiao ming', ['王小明']],
  ['ali', ['Alice']], ['555', ['李雷']], ['5', []], [unread, [unread]],
]) {
  search.value = query;
  search.oninput();
  assert.deepEqual(results.children.flatMap((row) => row.name ? [row.name] : []).sort(), names, query);
}

const { matchesContactName } = require('../contact-search.js');
assert.ok(matchesContactName('呂', 'lü'));
assert.ok(!matchesContactName(`李${unread}雷`, 'lilei'));
console.log('calls-contact-search: pinyin, literal names and phone digits passed');
