// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Your own relay card (shared/ui-relay.js): an empty relay hides Remove and says none is set,
// ready / connecting / an error each set their hint, and Save sends the address (trimmed) and
// the key. A stub UI keeps the card's own choices in view; the relay itself (shared/relay.js)
// is not loaded or changed here.
// Run: node shared/test/ui-relay.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const el = (tag, props = {}) => {
  const node = { tag, children: [], attrs: {}, className: '', value: '', oninput: null };
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'attrs') node.attrs = { ...v };
    else node[k] = v;
  }
  return node;
};

const sent = [];
const plain = () => JSON.parse(JSON.stringify(sent));
const UI = {
  el,
  api: { setNet: (p) => sent.push(p) },
  button(text, onClick, cls = '') {
    return { tag: 'button', text, className: cls, hidden: false, onclick: onClick };
  },
  row(label, hint, controls) {
    return {
      tag: 'row',
      label,
      hint: hint || '',
      controls,
      setHint(t) { this.hint = t || ''; },
    };
  },
  card(title, rows) { return { tag: 'card', title, rows }; },
};

const document = { activeElement: null };
const I18n = { t: (k, v) => String(k).replace(/\{(\w+)\}/g, (m, key) => (v && key in v ? v[key] : m)) };

const filename = path.resolve(__dirname, '..', 'ui-relay.js');
const source = fs.readFileSync(filename, 'utf8');
vm.runInNewContext(source, { UI, I18n, document }, { filename });

const card = UI.relayCard();
const [row, how] = card.el.rows;
const [addr, key, save, remove] = row.controls;

// ---- Empty relay: Remove is hidden and the hint says none is set. ----
card.update(null);
assert.strictEqual(remove.hidden, true, 'an empty relay hides Remove');
assert.strictEqual(row.hint, 'None: the phone connects on this network, the cable, Bluetooth or Tailscale', 'an empty relay says none is set');

// ---- A set relay shows Remove and each state its own hint. ----
const addrText = 'relay.example.com:47100';
card.update({ addr: addrText, state: 'ready' });
assert.strictEqual(remove.hidden, false, 'a set relay shows Remove');
assert.strictEqual(row.hint, 'Connected to the relay: a phone away from here can reach this computer', 'ready says it is connected');
assert.strictEqual(addr.value, addrText, 'the saved address fills the field');

card.update({ addr: addrText, state: 'connecting' });
assert.strictEqual(row.hint, 'Connecting to the relay…', 'connecting says it is connecting');

card.update({ addr: addrText, state: 'error', error: 'The relay’s key is wrong' });
assert.strictEqual(row.hint, 'Can’t reach the relay, The relay’s key is wrong', 'an error is named in the hint');

// ---- Back to empty: Remove hides again. ----
card.update({ addr: '', state: 'off' });
assert.strictEqual(remove.hidden, true, 'clearing the relay hides Remove again');

// ---- Save sends the trimmed address and the key. ----
sent.length = 0;
addr.value = '  relay.example.com:47100  ';
key.value = 's3cret-key';
save.onclick();
assert.deepStrictEqual(plain(), [{ relay: { addr: 'relay.example.com:47100', key: 's3cret-key' } }], 'Save sends the trimmed address and the key');

// ---- Remove clears both fields and sends the empty relay. ----
card.update({ addr: addrText, state: 'ready' });
sent.length = 0;
remove.onclick();
assert.strictEqual(addr.value, '', 'Remove clears the address');
assert.strictEqual(key.value, '', 'Remove clears the key');
assert.deepStrictEqual(plain(), [{ relay: { addr: '', key: '' } }], 'Remove sends the empty relay');

console.log('ui-relay: ok');
