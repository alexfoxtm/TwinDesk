// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Phone page's media card (shared/ui-nowplaying.js): its seek and volume sliders have an
// accessible name and read out their value as the localized time and a percentage, not the raw
// 0–1000 / 0–100 numbers. The readout follows a drag and a keyboard change, and neither the
// input/change routing nor the drag guard changes. A synthetic DOM, so no device is needed.
// Run: node shared/test/ui-nowplaying-a11y.js
'use strict';

const assert = require('assert');

// A minimal DOM: exactly what UI.nowPlaying() builds and updates.
function makeNode(tag, props = {}, kids = []) {
  const listeners = new Map();
  const node = {
    tag,
    children: [],
    attrs: {},
    classSet: new Set(),
    style: { setProperty(k, v) { node.style[k] = v; } },
    hidden: false,
    disabled: false,
    value: '',
    title: '',
    textContent: '',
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
    setAttribute(k, v) { node.attrs[k] = String(v); },
    getAttribute(k) { return node.attrs[k]; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type) { for (const fn of (listeners.get(type) || []).slice()) fn({ type }); },
    append(c) { node.children.push(c); },
    appendChild(c) { node.children.push(c); },
    replaceChildren(...cs) { node.children = cs; },
  };
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') {
      node.className = v;
      for (const c of String(v).split(/\s+/).filter(Boolean)) node.classSet.add(c);
    } else if (k === 'text') node.textContent = v;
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

const sent = [];
const device = [];
const timeouts = [];
global.document = {
  createElement: (tag) => makeNode(tag),
  createElementNS: (_ns, tag) => makeNode(tag),
};
global.window = { addEventListener() {}, dispatchEvent() {} };
global.localStorage = { getItem: () => null, setItem() {} };
global.setInterval = () => 0; // the card's 1 s tick; tick() also runs on every update
global.setTimeout = (fn) => { timeouts.push(fn); return timeouts.length; };
global.clearTimeout = () => {};
global.UI = {
  el: makeNode,
  api: {
    phoneMedia: (m) => sent.push(m),
    deviceDo: (m) => device.push(m),
    setAudio() {},
  },
  isPhone: () => true,
  npTint: () => true,
};

require('../ui-nowplaying.js');
const card = UI.nowPlaying();
const nodes = walk(card.el);
const seek = nodes.find((n) => n.tag === 'input' && n.attrs['aria-label'] === 'Position');
const vol = nodes.find((n) => n.tag === 'input' && n.attrs['aria-label'] === 'Media volume');
assert.ok(seek, 'the seek slider is named Position');
assert.ok(vol, 'the volume slider is named Media volume');

const state = (now, qs, id = 'phone-a') => ({
  phone: { connected: { id, name: id }, qs: qs || { volume: 0.4 } },
  audio: { receive: false },
  phoneMedia: { now },
});
const track = {
  title: 'Song', artist: 'Artist', appName: 'App', playing: false,
  position: 5000, duration: 20000, speed: 1, at: Date.now(),
  seek: true, prev: true, next: true,
};
card.update(state(track));

// The value a screen reader hears is the time gone, not 250 of 1000.
assert.strictEqual(seek.attrs['aria-valuetext'], '0:05', 'seek reads the time gone');
// The volume reads the phone's level as a percentage, not 40 of 100.
assert.strictEqual(vol.attrs['aria-valuetext'], '40%', 'volume reads a percentage');

// A drag: the readout follows the thumb, the drag guard still holds the bar, and change routes.
seek.value = '500';
seek.dispatch('input');
assert.strictEqual(seek.attrs['aria-valuetext'], '0:10', 'seek reads the dragged time');
card.update(state({ ...track, position: 15000 }));
assert.strictEqual(seek.value, '500', 'a state push does not move the bar under a drag');
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 10000 }], 'change still asks the phone to seek');
assert.strictEqual(seek.attrs['aria-valuetext'], '0:10', 'seek keeps the readout after change');

// Volume: the readout follows, and the debounced device command still routes.
vol.value = '70';
vol.dispatch('input');
assert.strictEqual(vol.attrs['aria-valuetext'], '70%', 'volume reads the dragged percentage');
assert.strictEqual(device.length, 0, 'the volume command waits for the debounce');
timeouts[timeouts.length - 1]();
assert.deepStrictEqual(device, [{ do: 'volume', stream: 'media', level: 0.7 }], 'volume still asks the phone');

// A track replaced under a drag: the old drag ends, the bar shows the replacement, and releasing
// the old drag seeks nothing. A drag on the replacement still routes.
const A = { ...track, app: 'a.app', title: 'A', duration: 20000, position: 10000 };
const B = { ...track, app: 'b.app', title: 'B', duration: 180000, position: 30000 };
card.update(state(A, { volume: 0.8 }, 'phone-a'));
seek.value = '500';
seek.dispatch('input');
assert.strictEqual(seek.attrs['aria-valuetext'], '0:10', 'a drag on A reads A’s time');
sent.length = 0;
card.update(state(B, { volume: 0.8 }, 'phone-a'));
assert.strictEqual(seek.value, '167', 'the replacement repaints over the stale drag');
seek.dispatch('change');
assert.deepStrictEqual(sent, [], 'releasing the old drag does not seek the replacement');
seek.value = '500';
seek.dispatch('input');
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 90000 }], 'the replacement drags and seeks normally');

// The track goes away under a drag: the bar and the drag guard reset too.
seek.value = '250';
seek.dispatch('input');
card.update(state(null, { volume: 0.8 }, 'phone-a'));
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 90000 }], 'with no track a release sends nothing');
card.update(state(A, { volume: 0.8 }, 'phone-a'));
assert.strictEqual(seek.value, '500', 'a returning track paints its own position');

// Another phone on the same track also ends the drag.
seek.value = '400';
seek.dispatch('input');
card.update(state(A, { volume: 0.8 }, 'phone-b'));
assert.strictEqual(seek.value, '500', 'a phone change repaints the bar');
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 90000 }], 'the replaced phone gets no stale seek');

// A pending volume debounce belongs to the phone it was dragged on: it is dropped when that phone
// is replaced, and the new phone's own level shows at once instead of the old one.
card.update(state(A, { volume: 0.8 }, 'phone-a'));
vol.value = '80';
vol.dispatch('input');
const staleVol = timeouts[timeouts.length - 1];
card.update(state(A, { volume: 0.2 }, 'phone-b'));
assert.strictEqual(vol.value, '20', 'the replaced phone shows its own level at once');
staleVol();
assert.deepStrictEqual(device, [{ do: 'volume', stream: 'media', level: 0.7 }], 'the replaced phone gets no stale level');
// The new phone's own drag still debounces and sends.
vol.value = '30';
vol.dispatch('input');
timeouts[timeouts.length - 1]();
assert.deepStrictEqual(device, [{ do: 'volume', stream: 'media', level: 0.7 }, { do: 'volume', stream: 'media', level: 0.3 }], 'the new phone sends its own level');

// The phone goes away with a level pending: it is dropped, not sent to whatever comes next.
vol.value = '60';
vol.dispatch('input');
const goneVol = timeouts[timeouts.length - 1];
card.update(state(null, { volume: 0.6 }, 'phone-b'));
goneVol();
assert.strictEqual(device.length, 2, 'a pending level is dropped when the phone goes away');

// No new controls and no automatic announcements: two sliders, and nothing live.
assert.strictEqual(nodes.filter((n) => n.tag === 'input').length, 2, 'no new input controls');
assert.ok(!nodes.some((n) => n.attrs['aria-live']), 'no live region announces tracks');

console.log('ui-nowplaying-a11y: ok');
