// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › the mixer (shared/ui-sound-mix.js): the volume and delay sliders read out the same
// percentage and milliseconds shown beside them, on render and on input, and the debounced
// commit still runs once with the new value. A synthetic DOM, so no device or sound is used.
// Run: node shared/test/ui-sound-mix-aria.js
'use strict';

const assert = require('node:assert/strict');

// A minimal DOM: exactly what UI.soundMixer() builds and updates.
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
    checked: false,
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
      add(c) { node.classSet.add(c); },
      contains(c) { return node.classSet.has(c); },
    },
    setAttribute(k, v) { node.attrs[k] = String(v); },
    getAttribute(k) { return node.attrs[k]; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) {
      const event = { type, target: node, ...ev };
      if (typeof node['on' + type] === 'function') node['on' + type](event);
      for (const fn of (listeners.get(type) || []).slice()) fn(event);
    },
    append(...cs) { for (const c of cs) node.children.push(c); },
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

// Fake timers, so the debounced commit can be counted and run by hand.
const timers = [];
let timerId = 0;
global.setTimeout = (fn) => { const id = ++timerId; timers.push({ id, fn, live: true }); return id; };
global.clearTimeout = (id) => { const t = timers.find((x) => x.id === id); if (t) t.live = false; };
const liveTimers = () => timers.filter((x) => x.live).length;
const runLast = () => {
  const t = [...timers].reverse().find((x) => x.live);
  assert.ok(t, 'a commit timer is pending');
  t.live = false;
  t.fn();
};

const I18n = {
  t: (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => vars && k in vars ? String(vars[k]) : m),
};
global.I18n = I18n;

const names = { me: 'Air' };
const routeCalls = [];
const audioCalls = [];
const api = {
  soundVolume(v) {
    if (v === undefined) return Promise.resolve({ volume: 0.3 });
    audioCalls.push({ soundVolume: v });
    return Promise.resolve({ volume: v });
  },
  soundRoute(m) { routeCalls.push(m); },
  setAudio(m) { audioCalls.push(m); },
  setConsent(...a) { audioCalls.push({ consent: a }); },
  soundSpeakers() {},
  soundOwn() {},
};

global.UI = {
  el: makeNode,
  api,
  fill: (text) => String(text).replace(/\{(\w+)\}/g, (m, k) => (k in names ? names[k] : m)),
  peer: (s) => ({ name: s.client.name, phone: false, os: s.client.os }),
  segmented(options) {
    const el = makeNode('div');
    for (const o of options) el.append(makeNode('button', { text: o.label }));
    return { el, value: '', set(v) { this.value = v; } };
  },
  switch(_onChange, opts = {}) {
    return { el: makeNode('input', { attrs: { 'aria-label': opts.label || '' } }), value: false, set(v) { this.value = v; }, disable() {} };
  },
  row(label, hint, controls = []) {
    const row = makeNode('div', {}, controls.map((c) => (c && c.el) || c));
    row.label = makeNode('span', { text: label });
    row.hint = makeNode('span', { text: hint || '' });
    row.setHint = (t) => { row.hint.textContent = t || ''; };
    return row;
  },
};

require('../ui-sound-mix.js');

async function main() {
  const mix = UI.soundMixer();
  const speaker = { id: 'spk1', name: 'Studio Display' };
  const state = {
    client: { id: 'peer-1', name: 'Studio', os: 'mac' },
    macName: 'Air',
    audio: {
      send: true, receive: true, sending: false, receiving: false,
      muteLocal: false, sync: false,
      remote: {
        outs: [speaker, { id: 'spk2', name: 'Built-in' }],
        route: [{ id: 'spk1', vol: 0.5, delay: 100 }],
        choose: true, custom: true, lat: 0,
      },
      local: { outs: [], route: [], choose: true, custom: false },
    },
  };
  mix.update(state);
  await Promise.resolve(); // readVolume()'s answer paints the system volume

  const nodes = walk(mix.el);
  const ranges = nodes.filter((n) => n.tag === 'input' && n.attrs.type === 'range');
  const volIn = ranges.find((n) => n.attrs.max === '1' && n.attrs['aria-label'] === 'Volume: Studio Display');
  const delayIn = ranges.find((n) => n.attrs.max === '500' && n.attrs['aria-label'] === 'Delay: Studio Display');
  const selfVol = ranges.find((n) => n.attrs.max === '1' && n.attrs['aria-label'] === 'Volume');
  assert.ok(volIn, 'the speaker volume slider is built');
  assert.ok(delayIn, 'the speaker delay slider is built');
  assert.ok(selfVol, 'this computer’s volume slider is built');

  // The readout beside a slider is the same text the slider shows.
  const readoutOf = (input) => {
    const parent = nodes.find((n) => (n.children || []).includes(input));
    return parent.children.find((c) => c.tag === 'span' && c.classSet.has('smx-pct'));
  };

  // On render: value, visible text and the spoken value agree.
  assert.equal(volIn.value, '0.5');
  assert.equal(readoutOf(volIn).textContent, '50%');
  assert.equal(volIn.attrs['aria-valuetext'], readoutOf(volIn).textContent, 'the volume reads out its visible percent');
  assert.equal(delayIn.value, '100');
  assert.equal(readoutOf(delayIn).textContent, '100 ms');
  assert.equal(delayIn.attrs['aria-valuetext'], readoutOf(delayIn).textContent, 'the delay reads out its visible milliseconds');
  assert.equal(selfVol.value, '0.3');
  assert.equal(readoutOf(selfVol).textContent, '30%');
  assert.equal(selfVol.attrs['aria-valuetext'], readoutOf(selfVol).textContent, 'the system volume reads out its visible percent');
  assert.equal(liveTimers(), 0, 'a render schedules no commit');
  assert.equal(routeCalls.length, 0, 'a render sends no route');

  // On input: the readout follows at once, one commit is scheduled, and it still carries the value.
  volIn.value = '0.73';
  volIn.dispatch('input');
  assert.equal(readoutOf(volIn).textContent, '73%');
  assert.equal(volIn.attrs['aria-valuetext'], '73%', 'the volume reads out the dragged percent');
  assert.equal(liveTimers(), 1, 'the volume input schedules one commit');
  assert.equal(routeCalls.length, 0, 'the route waits for the commit');
  runLast();
  assert.deepEqual(routeCalls.at(-1), { id: 'peer', dir: 'out', outs: [{ id: 'spk1', vol: 0.73, delay: 100 }], owner: 'peer-1' }, 'the volume commit still sends the new level');

  delayIn.value = '250';
  delayIn.dispatch('input');
  assert.equal(readoutOf(delayIn).textContent, '250 ms');
  assert.equal(delayIn.attrs['aria-valuetext'], '250 ms', 'the delay reads out the dragged milliseconds');
  assert.equal(liveTimers(), 1, 'the delay input schedules one commit');
  runLast();
  assert.deepEqual(routeCalls.at(-1), { id: 'peer', dir: 'out', outs: [{ id: 'spk1', vol: 0.73, delay: 250 }], owner: 'peer-1' }, 'the delay commit still sends the new milliseconds');

  // A later render repaints both, with no commit of its own.
  state.audio.remote.route = [{ id: 'spk1', vol: 0.2, delay: 40 }];
  mix.update(state);
  assert.equal(volIn.value, '0.2');
  assert.equal(volIn.attrs['aria-valuetext'], '20%', 'a render updates the spoken volume');
  assert.equal(readoutOf(volIn).textContent, '20%');
  assert.equal(delayIn.value, '40');
  assert.equal(delayIn.attrs['aria-valuetext'], '40 ms', 'a render updates the spoken delay');
  assert.equal(readoutOf(delayIn).textContent, '40 ms');
  assert.equal(liveTimers(), 0, 'a render still schedules no commit');

  console.log('ui-sound-mix-aria: ok');
}

main().catch((e) => { console.error(e); process.exit(1); });
