// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › the mixer (shared/ui-sound-mix.js): this computer's own "Play on {me} too"
// checkbox names it for a screen reader with the device's current name, not the
// literal template, and the name follows a rename on the next render. A synthetic
// DOM, so no device, speaker or sound is needed.
// Run: node shared/test/ui-sound-mix-a11y.js
'use strict';

const assert = require('assert');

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
    dispatch(type, ev = {}) { for (const fn of (listeners.get(type) || []).slice()) fn({ type, ...ev }); },
    append(...cs) { node.children.push(...cs.filter((c) => c != null && c !== false)); },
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

// The app's I18n: the real English catalog, so the key and its {me} placeholder are the shipped ones.
const I18n = require('../i18n.js');
const tr = I18n.create('en', { en: require('../lang/en.js') });
global.I18n = tr;

const sent = [];
// In the app UI.fill reads UI.peer(UI.state); the shell sets UI.state before the mixer renders.
global.UI = {
  el: makeNode,
  api: {
    setAudio: (m) => sent.push(m),
  },
  peer: (s) => ({ me: (s && s.macName) || 'This Mac', name: (s && s.peerName) || '' }),
  fill(text) {
    if (!text || !String(text).includes('{')) return text || '';
    const p = UI.peer(UI.state);
    return String(text).replace(/\{(\w+)\}/g, (m, k) => (k in p ? p[k] : m));
  },
  row(label, hint, kids) {
    const flat = (kids || []).map((k) => (k && k.el ? k.el : k));
    const node = makeNode('div', { class: 'row' }, [makeNode('span', { text: label }), ...flat]);
    node.setHint = (h) => { node.hint = h; };
    return node;
  },
  segmented(options, onChange) {
    const el = makeNode('div', { class: 'seg' }, options.map((o) => makeNode('button', { text: o.label })));
    let value = options[0] && options[0].value;
    return { el, set(v) { value = v; }, get() { return value; } };
  },
  switch(onChange, opts) {
    const el = makeNode('input', { attrs: { type: 'checkbox', 'aria-label': (opts && opts.label) || '' } });
    el.onchange = () => onChange(el.checked);
    return { el, set(v) { el.checked = !!v; } };
  },
};

require('../ui-sound-mix.js');
const mix = UI.soundMixer();
const findSelfCheck = () => walk(mix.el).find((n) => n.tag === 'input' && n.attrs.type === 'checkbox' && /^Play on/.test(n.attrs['aria-label'] || ''));

const push = (state) => { UI.state = state; mix.update(state); };

push({ macName: 'Studio', audio: {} });
const selfCheck = findSelfCheck();
assert.ok(selfCheck, 'the mixer has this computer’s Play on checkbox');
assert.strictEqual(selfCheck.attrs['aria-label'], tr.t('Play on {me} too', { me: 'Studio' }), 'the checkbox names this computer at the first render');
assert.ok(!selfCheck.attrs['aria-label'].includes('{me}'), 'no literal placeholder is left in the name');

// A rename: the same node keeps working, and its name follows the new device name.
push({ macName: 'Laptop', audio: {} });
assert.strictEqual(selfCheck.attrs['aria-label'], tr.t('Play on {me} too', { me: 'Laptop' }), 'the checkbox follows a rename on the next render');

// The action is unchanged: the checkbox still mutes or unmutes this computer's own playback.
sent.length = 0;
selfCheck.checked = false;
selfCheck.onchange();
assert.deepStrictEqual(sent, [{ muteLocal: true }], 'unticking mutes this computer');
selfCheck.checked = true;
selfCheck.onchange();
assert.deepStrictEqual(sent, [{ muteLocal: true }, { muteLocal: false }], 'ticking plays on this computer again');

console.log('ui-sound-mix a11y: ok');
