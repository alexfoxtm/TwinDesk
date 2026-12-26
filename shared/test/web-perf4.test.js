// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../../web/app.js'), 'utf8');

function slice(from, to) {
  const start = app.indexOf(from);
  const end = app.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, from);
  return app.slice(start, end);
}

const messages = { 'Hello {name}': 'Hola {name}', 'Empty|Gone': '' };
const tr = vm.runInNewContext(`${slice('  function tr(', '  function trNodes(')}\ntr`, { MESSAGES: messages });
const dropItems = vm.runInNewContext(`${slice('  function dropItems(', '  // ---- Drop ----')}\ndropItems`);

function trRef(text, vars) {
  const s = messages[text] || text.replace(/^[^|]*\|/, '');
  return vars ? s.replace(/\{(\w+)\}/g, (x, k) => (k in vars ? String(vars[k]) : x)) : s;
}

function dropRef(chat) {
  const items = [];
  let day = '';
  for (const x of chat) {
    if (x.kind === 'files') continue;
    const date = new Date(x.at);
    const d = date.toDateString();
    if (d !== day) { day = d; items.push(date); }
    items.push(x);
  }
  return items;
}

test('labels match the placeholder rules without copying a plain English string', () => {
  const plain = 'Overview';
  assert.equal(tr(plain), plain);
  assert.equal(tr(plain, {}), plain);
  const cases = [
    ['Hello {name}', { name: 'Ana' }],
    ['Hello {name}'],
    ['Empty|Gone', { name: 'x' }],
    ['prefix|Visible {n}', { n: 3 }],
    ['Keep {left} and {missing}', { left: 'A' }],
    ['a{b}c{d}e', { b: 1, d: null }],
    ['{{name}}', { name: 'Z' }],
    ['{naïve} stays', { naïve: 'no', name: 'Z' }],
    ['{not closed', { not: 1 }],
    ['{1a}', { '1a': 'yes' }],
    ['{a-b}', { a: 'A' }],
    ['brace } in name {name}', { name: 'a}b' }],
    ['x{a}{a}y', { a: 'Q' }],
    ['', { a: 1 }],
    ['no braces here at all'],
  ];
  for (const [text, vars] of cases) assert.equal(tr(text, vars), trRef(text, vars), text);
});

test('Drop day headers follow the messages and skip files', () => {
  const start = Date.UTC(2026, 0, 1);
  const chat = [];
  for (let i = 0; i < 80; i++) {
    chat.push({
      id: i,
      kind: i % 11 === 0 ? 'files' : 'drop',
      at: start + (i % 5) * 86400000 + i * 1000,
      text: 'm' + i,
    });
  }
  chat.push({ id: 80, kind: 'drop', at: Number.NaN, text: 'bad' });
  chat.push({ id: 81, at: start, text: 'bare' });
  const state = { offset: 12345, days: new WeakMap() };
  state.days.set(chat[1], 'WRONG');
  const once = dropItems(chat, state);
  const twice = dropItems(chat, state);
  const expect = dropRef(chat);
  // dropItems runs in its own realm, so its Date objects fail instanceof Date here.
  const day = (x) => x != null && x.id == null && typeof x.toDateString === 'function';
  assert.equal(state.offset, new Date().getTimezoneOffset());
  assert.equal(once.length, expect.length);
  for (let i = 0; i < expect.length; i++) {
    assert.equal(day(expect[i]), day(once[i]));
    assert.equal(day(expect[i]), day(twice[i]));
    if (day(expect[i])) {
      assert.equal(once[i].toDateString(), expect[i].toDateString());
      assert.equal(twice[i].toDateString(), expect[i].toDateString());
    } else {
      assert.equal(once[i], expect[i]);
      assert.equal(twice[i], expect[i]);
    }
  }
  assert.equal(once.some((x) => x.kind === 'files'), false);
  chat.push({ id: 82, kind: 'drop', at: start + 9 * 86400000, text: 'later' });
  const grown = dropItems(chat, state);
  assert.equal(grown.at(-1), chat.at(-1));
  assert.equal(grown.at(-2).toDateString(), new Date(chat.at(-1).at).toDateString());
  assert.equal(grown.length, dropRef(chat).length);
});
