// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Phone page's media card (shared/ui-nowplaying.js): a state push with the same track
// writes nothing and rebuilds nothing (the title, the labels, the Play/Pause icon, the seek and
// volume readouts and the drawer's hidden controls are all kept), while a real change still
// reaches the screen and the position goes on moving with the clock. A synthetic DOM that
// counts the nodes made and dropped and every write of a value a node already had, so no
// device or playback is needed. Run: node shared/test/ui-nowplaying-refresh.js
// NP_SRC points it at another ui-nowplaying.js (a receipt against an older one: the checkout one otherwise).
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const counts = { on: false, created: 0, removed: 0, redundant: [] };
const start = () => { counts.created = 0; counts.removed = 0; counts.redundant = []; counts.on = true; };
const stop = () => { counts.on = false; return { created: counts.created, removed: counts.removed, redundant: counts.redundant }; };

function makeNode(tag, props = {}, kids = []) {
  if (counts.on) counts.created++;
  const listeners = new Map();
  const node = {
    tag,
    children: [],
    attrs: {},
    classSet: new Set(),
    style: {
      values: {},
      setProperty(k, v) {
        if (counts.on && this.values[k] === String(v)) counts.redundant.push({ tag, what: k, value: String(v) });
        this.values[k] = String(v);
      },
    },
    _hidden: false,
    _disabled: false,
    _value: '',
    title: '',
    className: '',
    innerHTML: '',
    classList: {
      toggle(c, force) {
        const on = force === undefined ? !node.classSet.has(c) : !!force;
        if (on) node.classSet.add(c); else node.classSet.delete(c);
        return on;
      },
      contains(c) { return node.classSet.has(c); },
    },
    setAttribute(k, v) {
      if (counts.on && node.attrs[k] === String(v)) counts.redundant.push({ tag, what: k, value: String(v) });
      node.attrs[k] = String(v);
    },
    getAttribute(k) { return node.attrs[k]; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) { for (const fn of (listeners.get(type) || []).slice()) fn({ type, ...ev }); },
    append(c) { node.children.push(c); },
    appendChild(c) { node.children.push(c); },
    replaceChildren(...cs) {
      if (counts.on) counts.removed += node.children.length;
      node.children = cs;
    },
  };
  {
    let text = '';
    Object.defineProperty(node, 'textContent', {
      configurable: true,
      get: () => text,
      set(v) {
        if (counts.on && String(v) === text) counts.redundant.push({ tag, what: 'text', value: text });
        text = String(v);
      },
    });
    Object.defineProperty(node, 'value', {
      configurable: true,
      get: () => node._value,
      set(v) {
        if (counts.on && String(v) === node._value) counts.redundant.push({ tag, what: 'value', value: String(v) });
        node._value = String(v);
      },
    });
    Object.defineProperty(node, 'hidden', {
      configurable: true,
      get: () => node._hidden,
      set(v) {
        if (counts.on && node._hidden === !!v) counts.redundant.push({ tag, what: 'hidden', value: String(!!v) });
        node._hidden = !!v;
      },
    });
    Object.defineProperty(node, 'disabled', {
      configurable: true,
      get: () => node._disabled,
      set(v) {
        if (counts.on && node._disabled === !!v) counts.redundant.push({ tag, what: 'disabled', value: String(!!v) });
        node._disabled = !!v;
      },
    });
  }
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'attrs') for (const [a, av] of Object.entries(v)) node.attrs[a] = String(av);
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

global.document = { createElement: (tag) => makeNode(tag), createElementNS: (_ns, tag) => makeNode(tag) };
global.window = { addEventListener() {}, dispatchEvent() {} };
global.localStorage = { getItem: () => null, setItem() {} };
global.setInterval = () => 0; // the card's 1 s tick; tick() also runs on every update
global.setTimeout = () => 0;
global.clearTimeout = () => {};
const sent = [];
global.UI = {
  el: makeNode,
  api: { phoneMedia: (m) => sent.push(m), deviceDo: () => {}, setAudio() {} },
  isPhone: () => true,
  npTint: () => true,
};

// Run in this global scope, so a synthetic file can stand in for the checkout's.
const filename = process.env.NP_SRC ? path.resolve(process.env.NP_SRC) : require.resolve('../ui-nowplaying.js');
vm.runInThisContext(fs.readFileSync(filename, 'utf8'), { filename });
const card = UI.nowPlaying();

const track = {
  title: 'Song', artist: 'Artist', appName: 'App', playing: false,
  position: 5000, duration: 20000, speed: 1, at: Date.now(),
  seek: true, prev: true, next: true,
};
const state = (now = track, volume = 0.4) => ({
  phone: { connected: { id: 'phone-a', name: 'Pixel' }, qs: { volume } },
  audio: { receive: false },
  phoneMedia: { now },
});

card.update(state());
const ctl = (label) => walk(card.el).find((n) => n.attrs && n.attrs['aria-label'] === label);
const play = ctl('Play');
const icon = play.children[0];
const title = walk(card.el).find((n) => n.tag === 'div' && n.textContent === 'Song');

// ---- The second identical push: nothing made, nothing dropped, nothing written again. ----
start();
card.update(state());
const again = stop();
assert.strictEqual(again.created, 0, 'a repeated push creates no node');
assert.strictEqual(again.removed, 0, 'a repeated push removes no node');
assert.deepStrictEqual(again.redundant, [], 'a repeated push rewrites no unchanged text, value, attribute or flag');
assert.strictEqual(ctl('Play'), play, 'the Play button is kept');
assert.strictEqual(play.children[0], icon, 'the Play/Pause icon is kept, not rebuilt');

// ---- A real change still reaches the screen. ----
card.update(state({ ...track, title: 'Other', artist: 'Someone', playing: true, position: 12000 }, 0.8));
assert.strictEqual(title.textContent, 'Other', 'the new title is shown');
assert.strictEqual(ctl('Pause'), play, 'the button now says Pause');
assert.strictEqual(play.getAttribute('aria-label'), 'Pause', 'its name follows');
assert.ok(play.children[0] !== icon, 'the icon is replaced when what plays really changes');
const vol = walk(card.el).find((n) => n.attrs['aria-label'] === 'Media volume');
assert.strictEqual(vol.value, '80', 'the new volume is shown');
const seek = walk(card.el).find((n) => n.attrs['aria-label'] === 'Position');
assert.match(seek.attrs['aria-valuetext'], /^0:12 \/ 0:20$/, 'the position reads out');

// ---- Time-based values still move: a later push with the clock further on moves the seek bar. ----
const realNow = Date.now;
const base = 1800000000000;
Date.now = () => base;
const playing = { ...track, playing: true, position: 2000, at: base };
card.update(state(playing));
const atStart = Number(seek.value);
Date.now = () => base + 4000;
card.update(state(playing));
assert.ok(Number(seek.value) > atStart, 'the seek bar moves as it plays, even with the same state');
Date.now = realNow;

console.log('ui-nowplaying-refresh: ok');
