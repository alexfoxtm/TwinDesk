// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The sound mixer's Sync gear (shared/ui-sound-mix.js): it is a disclosure, so its
// aria-expanded says whether the delay row is actually shown, after a click and after a
// render that hides the row (the speaker or device was unticked), and aria-controls names
// that row with an id no other gear shares. Each speaker's tick, volume, delay and gear are
// named by their translated action and that speaker, and a rename updates those names
// without rebuilding the row. The gates and routing are unchanged: a gear click and a
// rename send no route. A synthetic DOM, so no device or playback is needed.
// Run: node shared/test/ui-sound-mix-gear.js
'use strict';

const assert = require('assert');

// A minimal DOM: exactly what the mixer builds and updates.
function makeNode(tag, props = {}, kids = []) {
  const attrs = new Map();
  const classes = new Set();
  const node = {
    tag,
    children: [],
    hidden: false,
    disabled: false,
    checked: false,
    value: '',
    title: '',
    textContent: '',
    innerHTML: '',
    offsetParent: null,
    style: { setProperty(k, v) { node.style[k] = v; } },
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
    classList: {
      contains: (c) => classes.has(c),
      toggle(c, force) {
        const on = force === undefined ? !classes.has(c) : !!force;
        if (on) classes.add(c); else classes.delete(c);
        return on;
      },
      add: (c) => classes.add(c),
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute: (k) => attrs.has(k),
    get attrs() { return Object.fromEntries(attrs); },
    append(...cs) { for (const c of cs) if (c != null) node.children.push(c); },
  };
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'attrs') for (const [a, av] of Object.entries(v)) attrs.set(a, String(av));
    else node[k] = v;
  }
  for (const c of [].concat(kids)) if (c != null && c !== false) node.children.push(c);
  return node;
}

const walk = (n, out = []) => {
  out.push(n);
  for (const c of n.children || []) if (c && c.tag) walk(c, out);
  return out;
};

const routes = [];
let state = null;
global.I18n = { t: (k, v) => String(k).replace(/\{(\w+)\}/g, (m, key) => (v && key in v ? v[key] : m)) };
global.UI = {
  el: makeNode,
  fill: (text) => String(text || '').replace(/\{me\}/g, (state && state.peer && state.peer.name) || 'this device'),
  peer: (s) => (s && s.peer) || null,
  segmented(options) {
    const el = makeNode('div', { class: 'seg' }, options.map((o) => makeNode('button', { text: o.label })));
    return { el, set() {} };
  },
  switch() {
    const el = makeNode('input', { attrs: { type: 'checkbox' } });
    return { el, set(v) { el.checked = !!v; } };
  },
  row() {
    const el = makeNode('div', { class: 'row' });
    el.setHint = () => {};
    return el;
  },
  api: {
    setAudio() {},
    setConsent() {},
    soundRoute: (r) => routes.push(r),
  },
};

require('../ui-sound-mix.js');
const mixer = UI.soundMixer();

const speaker = (id, name) => ({ id, name, def: id === 'spk1' });
const peerState = (sendOn, secondName = 'Studio display') => ({
  link: { state: 'connected' },
  peer: { name: 'Studio', os: 'mac' },
  audio: {
    send: sendOn,
    receive: false,
    remote: {
      choose: true,
      custom: true,
      outs: [speaker('spk1', 'Desk speakers'), speaker('spk2', secondName)],
      route: [{ id: 'spk1', vol: 0.5, delay: 0 }, { id: 'spk2', vol: 0.8, delay: 120 }],
    },
  },
});
state = peerState(true);
mixer.update(state);

const nodes = walk(mixer.el);
const gears = nodes.filter((n) => n.tag === 'button' && n.className && n.className.split(' ').includes('smx-gear'));
const rows = nodes.filter((n) => n.className && n.className.split(' ').includes('smx-sync'));
assert.strictEqual(gears.length, 2, 'one gear per listed speaker');
assert.strictEqual(rows.length, 2, 'one delay row per listed speaker');

// aria-controls names the row each gear opens, and no two gears share an id.
for (let i = 0; i < gears.length; i++) {
  const id = gears[i].getAttribute('aria-controls');
  assert.ok(id, `gear ${i} has aria-controls`);
  assert.strictEqual(rows[i].getAttribute('id'), id, `gear ${i} controls its own row`);
}
assert.notStrictEqual(gears[0].getAttribute('aria-controls'), gears[1].getAttribute('aria-controls'), 'the ids are unique');

// A closed disclosure: the row starts hidden even for a ticked speaker.
for (let i = 0; i < gears.length; i++) {
  assert.strictEqual(rows[i].hidden, true, `row ${i} starts hidden`);
  assert.strictEqual(gears[i].getAttribute('aria-expanded'), 'false', `gear ${i} starts collapsed`);
}

// ---- Names: one speaker's tick, volume, delay and gear are told apart, and a rename follows
// without rebuilding the row (same speaker id: the mixer keeps its nodes). ----
const speakerRows = () => walk(mixer.el)
  .filter((n) => n.className && n.className.split(' ').includes('smx-out'))
  .map((row) => {
    const line = row.children.find((c) => c.className && c.className.split(' ').includes('smx-line'));
    const oname = line && line.children.find((c) => c.className && c.className.split(' ').includes('smx-oname'));
    if (!oname) return null; // the "This device" system row has no speaker name
    const check = line.children.find((c) => c.className && c.className.split(' ').includes('smx-check'));
    const volEl = row.children.find((c) => c.className && c.className.split(' ').includes('smx-vol'));
    const range = volEl.children.find((c) => c.className && c.className.split(' ').includes('smx-range'));
    const gear = volEl.children.find((c) => c.tag === 'button');
    const delay = rows[gears.indexOf(gear)].children.find((c) => c.tag === 'input');
    return { row, oname, check, range, gear, delay };
  })
  .filter(Boolean);

const named = speakerRows();
assert.strictEqual(named.length, 2, 'one named row per listed speaker');
['Desk speakers', 'Studio display'].forEach((name, i) => {
  const x = named[i];
  assert.strictEqual(x.check.getAttribute('aria-label'), 'Play on ' + name, `tick ${i} names its action and speaker`);
  assert.strictEqual(x.range.getAttribute('aria-label'), 'Volume: ' + name, `volume ${i} names its action and speaker`);
  assert.strictEqual(x.delay.getAttribute('aria-label'), 'Delay: ' + name, `delay ${i} names its action and speaker`);
  assert.strictEqual(x.gear.getAttribute('aria-label'), 'Sync: ' + name, `gear ${i} names its action and speaker`);
  const labels = [x.check, x.range, x.delay, x.gear].map((n) => n.getAttribute('aria-label'));
  assert.strictEqual(new Set(labels).size, 4, `speaker ${i}'s four controls have distinct names`);
});

// Rename the second speaker: same id, so no row is rebuilt, but every name follows.
const before = named[1];
const routesBeforeRename = routes.length;
state = peerState(true, 'Studio monitor');
mixer.update(state);
const after = speakerRows()[1];
assert.strictEqual(after.check, before.check, 'the rename keeps the tick');
assert.strictEqual(after.range, before.range, 'the rename keeps the volume');
assert.strictEqual(after.gear, before.gear, 'the rename keeps the gear');
assert.strictEqual(after.delay, before.delay, 'the rename keeps the delay');
assert.strictEqual(after.oname.textContent, 'Studio monitor', 'the visible name follows the rename');
assert.strictEqual(after.check.getAttribute('aria-label'), 'Play on Studio monitor', 'the tick follows the rename');
assert.strictEqual(after.range.getAttribute('aria-label'), 'Volume: Studio monitor', 'the volume follows the rename');
assert.strictEqual(after.delay.getAttribute('aria-label'), 'Delay: Studio monitor', 'the delay follows the rename');
assert.strictEqual(after.gear.getAttribute('aria-label'), 'Sync: Studio monitor', 'the gear follows the rename');
assert.strictEqual(routes.length, routesBeforeRename, 'a rename sends no route');

// Click opens, click closes: aria-expanded follows the row both ways, and no route is sent.
const routesBefore = routes.length;
gears[0].onclick();
assert.strictEqual(rows[0].hidden, false, 'a click shows the row');
assert.strictEqual(gears[0].getAttribute('aria-expanded'), 'true', 'a click expands the gear');
gears[0].onclick();
assert.strictEqual(rows[0].hidden, true, 'a second click hides the row');
assert.strictEqual(gears[0].getAttribute('aria-expanded'), 'false', 'a second click collapses the gear');
assert.strictEqual(routes.length, routesBefore, 'opening or closing the gear sends no route');

// A render that hides the row (the device is unticked) must collapse the gear too.
gears[0].onclick();
assert.strictEqual(gears[0].getAttribute('aria-expanded'), 'true', 'the gear is open before the render');
state = peerState(false);
mixer.update(state);
assert.strictEqual(rows[0].hidden, true, 'unticking the device hides the delay row');
assert.strictEqual(gears[0].getAttribute('aria-expanded'), 'false', 'the render leaves no gear expanded over a hidden row');
assert.strictEqual(rows[1].hidden, true, 'the unticked device hides every delay row');
assert.strictEqual(gears[1].getAttribute('aria-expanded'), 'false', 'every gear follows its row');

console.log('ok: Sync gear disclosure and speaker control names');
