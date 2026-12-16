// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The sound mixer's Sync gear (shared/ui-sound-mix.js): it is a disclosure, so its
// aria-expanded says whether the delay row is actually shown, after a click, after a
// render that hides the row (the speaker or device was unticked) and after Escape (which
// collapses it and gives the keyboard back to its gear), and aria-controls names that row
// with an id no other gear shares. Each speaker's tick, volume, delay and gear are named by
// their translated action and that speaker, and a rename updates those names without
// rebuilding the row. A refresh with the same state keeps every control, the focus and an
// open disclosure, and rewrites no unchanged text or name. The periodic system-volume read
// never refills its slider while it has the keyboard. A speaker added or removed rebuilds the rows, and the focused
// control is found again by its device, speaker and action while it still exists; one whose
// speaker went away is replaced by nothing, focus outside the mixer is left alone, and no
// route is sent. A real link drop (no client and no speaker list, as routes.reset leaves it)
// rebuilds the row: the device tick keeps the keyboard by identity, a mid-drag slider is
// replaced and its pending edit dropped. A detached control's handler still names its own
// row, but never moves the peer identity the next state is keyed to. The gates and routing are otherwise unchanged: a gear click and a rename
// send no route. A synthetic DOM, so no device or playback is needed.
// Run: node shared/test/ui-sound-mix-gear.js
'use strict';

const assert = require('assert');

// The stub browser's focus: one control at a time. Like a real browser it refuses to focus a hidden
// control, and moving or removing a node blurs it (a reparent is a remove and an insert).
globalThis.document = { activeElement: null };

const walk = (n, out = []) => {
  out.push(n);
  for (const c of n.children || []) if (c && c.tag) walk(c, out);
  return out;
};
const visible = (n) => { for (let x = n; x; x = x.parentNode) if (x.hidden) return false; return true; };
const holds = (root, n) => !!n && walk(root).includes(n);
const blurWithin = (root) => { if (holds(root, document.activeElement)) document.activeElement = null; };
function attach(parent, child) {
  if (!child || !child.tag) return;
  if (child.parentNode) {
    const old = child.parentNode;
    const i = old.children.indexOf(child);
    if (i >= 0) old.children.splice(i, 1);
    blurWithin(child);
  }
  child.parentNode = parent;
  parent.children.push(child);
}

// Every write that sets a value a node already has: an unchanged refresh must add none, since a
// screen reader can take an identical text or aria-label write for a change and announce it again.
const redundant = [];

// A minimal DOM: exactly what the mixer builds and updates.
function makeNode(tag, props = {}, kids = []) {
  const attrs = new Map();
  const classes = new Set();
  let text = '';
  const node = {
    tag,
    children: [],
    parentNode: null,
    disabled: false,
    checked: false,
    value: '',
    title: '',
    focus() { if (visible(node)) document.activeElement = node; },
    // Like the real DOM: setting textContent replaces the children.
    get textContent() { return text; },
    set textContent(v) {
      if (String(v) === text) redundant.push({ tag, what: 'text', value: text });
      for (const c of node.children) blurWithin(c);
      text = String(v);
      node.children.length = 0;
    },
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
    setAttribute(k, v) {
      if (attrs.get(k) === String(v)) redundant.push({ tag, what: k, value: String(v) });
      attrs.set(k, String(v));
    },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute: (k) => attrs.has(k),
    get attrs() { return Object.fromEntries(attrs); },
    append(...cs) { for (const c of cs) if (c != null) attach(node, c); },
  };
  // Like a real browser: hiding a node blurs whatever had the keyboard inside it (to the body).
  let hidden = false;
  Object.defineProperty(node, 'hidden', {
    get: () => hidden,
    set(v) { hidden = !!v; if (hidden) blurWithin(node); },
  });
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'attrs') for (const [a, av] of Object.entries(v)) attrs.set(a, String(av));
    else node[k] = v;
  }
  for (const c of [].concat(kids)) if (c != null && c !== false) attach(node, c);
  return node;
}

const routes = [];
const ownCalls = [];
let state = null;

// This computer's own audio outputs, synthetic: the default one (spk1) plus extras (spk2, spk3).
// A device change re-reads them, exactly as the real mixer's devicechange listener does.
const ownDevices = [
  { kind: 'audiooutput', deviceId: 'default', label: 'Default - Desk speakers' },
  { kind: 'audiooutput', deviceId: 'spk1', label: 'Desk speakers' },
  { kind: 'audiooutput', deviceId: 'spk2', label: 'Studio display' },
  { kind: 'audiooutput', deviceId: 'spk3', label: 'Bluetooth headset' },
];
const deviceChanges = [];
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    mediaDevices: {
      enumerateDevices: async () => ownDevices.map((d) => ({ ...d })),
      addEventListener(type, fn) { if (type === 'devicechange') deviceChanges.push(fn); },
    },
  },
});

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
    soundOwn: (v) => ownCalls.push(v),
    soundSpeakers() {},
  },
};

require('../ui-sound-mix.js');
const mixer = UI.soundMixer();

const speaker = (id, name) => ({ id, name, def: id === 'spk1' });
const peerState = (sendOn, secondName = 'Studio display', clientId = 'peer-a') => ({
  link: { state: 'connected' },
  peer: { name: 'Studio', os: 'mac' },
  client: { id: clientId, name: 'Studio', os: 'mac' },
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

// ---- A refresh with the same state: every control and row is kept, focus and an open
// disclosure stay, and no text or name is written again (nothing to re-announce). ----
const tickNow = () => walk(mixer.el).find((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox' && n.getAttribute('aria-label') === 'Studio');
const ctl = (label) => walk(mixer.el).find((n) => n.getAttribute && n.getAttribute('aria-label') === label);
const tickKeep = tickNow();
const volKeep = ctl('Volume: Studio monitor');
const delayKeep = ctl('Delay: Studio monitor');
const gearKeep = ctl('Sync: Studio monitor');
gearKeep.onclick();
assert.strictEqual(gearKeep.getAttribute('aria-expanded'), 'true', 'the gear is open before the refresh');
volKeep.focus();
const routesBeforeRefresh = routes.length;
redundant.length = 0;
mixer.update(peerState(true, 'Studio monitor', 'peer-a'));
assert.strictEqual(tickNow(), tickKeep, 'a refresh keeps the tick');
assert.strictEqual(ctl('Volume: Studio monitor'), volKeep, 'a refresh keeps the volume');
assert.strictEqual(ctl('Delay: Studio monitor'), delayKeep, 'a refresh keeps the delay');
assert.strictEqual(ctl('Sync: Studio monitor'), gearKeep, 'a refresh keeps the gear');
assert.strictEqual(document.activeElement, volKeep, 'a refresh keeps the focus');
assert.strictEqual(gearKeep.getAttribute('aria-expanded'), 'true', 'a refresh keeps the open disclosure open');
assert.deepStrictEqual(redundant, [], 'a refresh rewrites no unchanged text or name');
assert.strictEqual(routes.length, routesBeforeRefresh, 'a refresh sends no route');
gearKeep.onclick(); // close it again for the tests after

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

// ---- Escape closes the delay disclosure from the delay or from the gear, and
// aria-expanded follows; a refresh in between neither closes nor re-opens it. ----
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
const escGear = ctl('Sync: Studio monitor');
escGear.onclick();
assert.strictEqual(escGear.getAttribute('aria-expanded'), 'true', 'the gear is open before Escape');
mixer.update(peerState(true, 'Studio monitor', 'peer-a'));
assert.strictEqual(escGear.getAttribute('aria-expanded'), 'true', 'a refresh leaves the open gear open');
const escDelay = ctl('Delay: Studio monitor');
escDelay.focus();
let escapeTaken = 0;
escDelay.onkeydown({ key: 'Escape', preventDefault: () => { escapeTaken++; } });
assert.strictEqual(visible(escDelay), false, 'Escape hides the delay row');
assert.strictEqual(escGear.getAttribute('aria-expanded'), 'false', 'Escape collapses the gear');
assert.strictEqual(document.activeElement, escGear, 'Escape returns the keyboard to its gear');
assert.strictEqual(escapeTaken, 1, 'Escape is taken from the window, not left to close it');
escGear.onclick();
escGear.onkeydown({ key: 'Escape', preventDefault: () => { escapeTaken++; } });
assert.strictEqual(escGear.getAttribute('aria-expanded'), 'false', 'Escape on the open gear collapses it too');
assert.strictEqual(escapeTaken, 2, 'the gear takes its own Escape');
let closedTaken = 0;
escGear.onkeydown({ key: 'Escape', preventDefault: () => { closedTaken++; } });
assert.strictEqual(closedTaken, 0, 'a closed gear leaves Escape to the window');
escGear.onclick();
let otherTaken = 0;
escGear.onkeydown({ key: 'Enter', preventDefault: () => { otherTaken++; } });
assert.strictEqual(escGear.getAttribute('aria-expanded'), 'true', 'another key leaves the disclosure open');
assert.strictEqual(otherTaken, 0, 'another key is not taken');
escGear.onclick();

// ---- Focus across a rebuild: adding a speaker recreates every row, but the focused control that
// still exists (same device, speaker and action) keeps the keyboard, no other control takes it,
// focus outside the mixer is left alone, and nothing is routed. ----
const control = (label) => walk(mixer.el).find((n) => n.getAttribute && n.getAttribute('aria-label') === label);
state = peerState(true, 'Studio monitor');
mixer.update(state);
const spk2Vol = control('Volume: Studio monitor');
spk2Vol.focus();
assert.strictEqual(document.activeElement, spk2Vol, 'the stub browser focuses the volume');
const routesBeforeFocus = routes.length;
state = peerState(true, 'Studio monitor');
state.audio.remote.outs.push(speaker('spk3', 'USB speakers'));
state.audio.remote.route.push({ id: 'spk3', vol: 1, delay: 0 });
mixer.update(state);
const spk2VolAfter = control('Volume: Studio monitor');
assert.notStrictEqual(spk2VolAfter, spk2Vol, 'the added speaker rebuilt the row');
assert.strictEqual(document.activeElement, spk2VolAfter, 'focus returns to the same speaker’s volume, not another control');
assert.strictEqual(routes.length, routesBeforeFocus, 'restoring focus sends no route');

// A focused speaker that is removed matches nothing afterwards: no other control is focused.
const spk3Gear = control('Sync: USB speakers');
spk3Gear.focus();
state = peerState(true, 'Studio monitor');
mixer.update(state);
assert.strictEqual(control('Sync: USB speakers'), undefined, 'the removed speaker has no control');
assert.ok(!walk(mixer.el).includes(document.activeElement), 'a removed speaker’s control is not replaced by another');

// Focus outside the mixer is never moved by a rebuild.
const outside = makeNode('button');
outside.focus();
state = peerState(true, 'Studio monitor');
state.audio.remote.outs.push(speaker('spk3', 'USB speakers'));
mixer.update(state);
assert.strictEqual(document.activeElement, outside, 'a rebuild never steals focus from outside the mixer');

// ---- Same speaker id, a different Direct peer: focus belongs to the real client id, not the
// 'peer' routing sentinel, so a rebuild never hands one peer's tick or volume to another. ----
const tickOf = (label) => walk(mixer.el).find((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox' && n.getAttribute('aria-label') === label);
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
const tickA = tickOf('Studio');
tickA.focus();
assert.strictEqual(document.activeElement, tickA, 'the stub browser focuses the peer tick');
const routesBeforePeer = routes.length;
state = peerState(true, 'Studio monitor', 'peer-b');
state.audio.remote.outs.push(speaker('spk3', 'USB speakers'));
state.audio.remote.route.push({ id: 'spk3', vol: 1, delay: 0 });
mixer.update(state);
assert.notStrictEqual(tickOf('Studio'), tickA, 'the peer change and added speaker rebuilt the row');
assert.strictEqual(document.activeElement, null, 'another peer’s tick never takes the focus');
assert.strictEqual(routes.length, routesBeforePeer, 'losing focus sends no route');

const volB = control('Volume: Studio monitor');
volB.focus();
assert.strictEqual(document.activeElement, volB, 'the stub browser focuses the peer volume');
state = peerState(true, 'Studio monitor', 'peer-c');
state.audio.remote.outs.push(speaker('spk4', 'HDMI'));
mixer.update(state);
assert.notStrictEqual(control('Volume: Studio monitor'), volB, 'the peer change rebuilt the volume');
assert.strictEqual(document.activeElement, null, 'another peer’s volume never takes the focus');

// The same speakers and no added speaker: only the device behind the row changed. The row still
// belongs to its owner, so it is rebuilt for the new one and no focused control carries over.
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
const sameA = control('Volume: Studio monitor');
sameA.focus();
assert.strictEqual(document.activeElement, sameA, 'the stub browser focuses the peer volume');
state = peerState(true, 'Studio monitor', 'peer-b'); // identical speakers: only the peer changed
mixer.update(state);
const sameB = control('Volume: Studio monitor');
assert.notStrictEqual(sameB, sameA, 'the owner change rebuilds the row even when the speakers are the same');
assert.strictEqual(document.activeElement, null, 'a same-id control of another peer never takes the focus');

// ---- A real link drop (no client, and no speaker list: the receiver's routes reset) is not a
// different peer: the row is rebuilt with no speakers, a focused control that still exists (the
// device tick) keeps the keyboard by identity, and a slider mid-drag is replaced. Reconnecting the
// same peer rebuilds again and keeps the tick's focus, but the slider is a new node with the route's
// value, not the drag's. ----
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
const tickDrop = tickOf('Studio');
const volDrop = control('Volume: Studio monitor');
tickDrop.focus();
assert.strictEqual(document.activeElement, tickDrop, 'the stub browser focuses the peer tick');
const routesBeforeDrop = routes.length;
state = peerState(true, 'Studio monitor', 'peer-a');
state.client = null; // the link dropped
state.audio.remote = null; // and routes.reset() cleared the speakers it listed
mixer.update(state);
assert.notStrictEqual(tickOf('Studio'), tickDrop, 'the drop rebuilds the row');
assert.strictEqual(document.activeElement, tickOf('Studio'), 'the tick that still exists keeps the keyboard by identity');
assert.strictEqual(control('Volume: Studio monitor'), undefined, 'no speakers are listed, so the slider is gone');
assert.strictEqual(routes.length, routesBeforeDrop, 'a link drop sends no route');
const tickBack = tickOf('Studio');
state = peerState(true, 'Studio monitor', 'peer-a'); // reconnected, same peer
mixer.update(state);
assert.notStrictEqual(tickOf('Studio'), tickBack, 'the reconnect rebuilds the row again');
assert.strictEqual(document.activeElement, tickOf('Studio'), 'and the tick keeps the keyboard by identity');
assert.notStrictEqual(control('Volume: Studio monitor'), volDrop, 'the reconnected slider is a new node, not the dragged one');
assert.strictEqual(routes.length, routesBeforeDrop, 'reconnecting sends no route');

// ---- A real drop, then a DIFFERENT peer: the drop keeps the tick's identity, the peer change
// rebuilds with no focus carried over, and no route. ----
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
const tickOther = tickOf('Studio');
tickOther.focus();
state = peerState(true, 'Studio monitor', 'peer-a');
state.client = null;
state.audio.remote = null;
mixer.update(state);
assert.strictEqual(document.activeElement, tickOf('Studio'), 'the drop keeps the focused tick by identity');
const routesBeforeOther = routes.length;
state = peerState(true, 'Studio monitor', 'peer-b');
mixer.update(state);
assert.notStrictEqual(tickOf('Studio'), tickOther, 'a different peer after the drop rebuilds the row');
assert.strictEqual(document.activeElement, null, 'and its tick never takes the focus');
assert.strictEqual(routes.length, routesBeforeOther, 'and nothing is routed');

// ---- A detached control of a row a peer change rebuilt still names its own row, but never moves
// the identity the next state is keyed to: the owner is read, never written, outside a render. ----
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
const staleTick = control('Play on Studio monitor'); // the speaker tick of peer-a's row
const staleVol = control('Volume: Studio monitor');
staleVol.value = '0.19';
staleVol.oninput(); // a pending edit bound to peer-a
state = peerState(true, 'Studio monitor', 'peer-b');
mixer.update(state); // rebuilt for peer-b: staleTick is detached
const routesBeforeStale = routes.length;
staleTick.checked = true;
staleTick.onchange(); // a queued event from the detached control
assert.strictEqual(routes.length, routesBeforeStale + 1, 'the stale control still sends once');
assert.strictEqual(routes[routes.length - 1].owner, 'peer-a', 'and names the row it came from, never peer-b');
tickOf('Studio').focus();
state = peerState(true, 'Studio monitor', 'peer-b');
state.client = null;
state.audio.remote = null; // a drop right after
mixer.update(state);
assert.strictEqual(document.activeElement, tickOf('Studio'), 'the drop still belongs to peer-b, so its tick keeps the keyboard');
assert.strictEqual(tickOf('Studio').getAttribute('aria-label'), 'Studio', 'the row is the same peer’s');

// ---- A focused delay whose disclosure collapses on the rebuild: the keyboard goes to its
// surviving gear, never to the hidden slider. ----
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
const gearOpen = control('Sync: Studio monitor');
gearOpen.onclick();
const delayOpen = control('Delay: Studio monitor');
delayOpen.focus();
assert.strictEqual(document.activeElement, delayOpen, 'the open delay takes the focus');
const routesBeforeCollapse = routes.length;
state = peerState(true, 'Studio monitor', 'peer-a');
state.audio.remote.outs.push(speaker('spk3', 'USB speakers'));
mixer.update(state);
const gearAfter = control('Sync: Studio monitor');
assert.notStrictEqual(gearAfter, gearOpen, 'the added speaker rebuilt the gear');
assert.ok(!visible(control('Delay: Studio monitor')), 'the rebuilt disclosure is collapsed');
assert.strictEqual(document.activeElement, gearAfter, 'the collapsed delay hands focus to its surviving gear');
assert.strictEqual(routes.length, routesBeforeCollapse, 'the fallback sends no route');

// ---- Every way the Sync row closes while the keyboard is in it: the gear, Escape, a state push,
// the speaker being switched off, and a rebuild. Focus never falls to the page body: it goes to
// that row's gear while the gear is shown and enabled, else to the device's tick. A dialog in
// front owns the keyboard, so nothing is handed back behind it. (Opening another row is not a way
// this row closes: each disclosure is independent.)
const gearNow = () => control('Sync: Studio monitor');
const delayNow = () => control('Delay: Studio monitor');
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);

// The gear, closing its own row.
gearNow().onclick();
delayNow().focus();
assert.strictEqual(document.activeElement, delayNow(), 'the open delay takes the keyboard');
gearNow().onclick();
assert.strictEqual(visible(delayNow()), false, 'the gear hides its row');
assert.strictEqual(document.activeElement, gearNow(), 'a gear closing its row with the keyboard in it takes it back');

// A state push that unt ticks the speaker hides the gear too: the device's tick gets it.
gearNow().onclick();
delayNow().focus();
state = peerState(true, 'Studio monitor', 'peer-a');
state.audio.remote.route = [{ id: 'spk1', vol: 0.5 }]; // spk2 switched off
mixer.update(state);
assert.strictEqual(visible(gearNow()), false, 'the switched-off speaker hides its gear');
assert.strictEqual(document.activeElement, tickOf('Studio'), 'a hidden gear hands the keyboard to the device’s tick, never the body');

// A rebuild with the speaker still ticked: the rebuilt gear is the landing place.
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
gearNow().onclick();
delayNow().focus();
state = peerState(true, 'Studio monitor', 'peer-a');
state.audio.remote.outs.push(speaker('spk7', 'AirPlay'));
mixer.update(state);
assert.ok(visible(gearNow()), 'the rebuilt gear is shown');
assert.strictEqual(document.activeElement, gearNow(), 'a rebuild hands the keyboard to the rebuilt gear');

// A dialog in front owns the keyboard: a rebuild that would otherwise hand it to the gear
// leaves it alone.
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
gearNow().onclick();
delayNow().focus();
assert.strictEqual(document.activeElement, delayNow(), 'the open delay takes the keyboard again');
const modal = { hidden: false, getClientRects: () => [{}], contains: () => false };
const realQsa = document.querySelectorAll;
document.querySelectorAll = () => [modal];
state = peerState(true, 'Studio monitor', 'peer-a');
state.audio.remote.outs.push(speaker('spk8', 'AirPlay 2'));
mixer.update(state);
if (realQsa) document.querySelectorAll = realQsa; else delete document.querySelectorAll;
assert.ok(visible(gearNow()), 'the rebuilt gear is shown');
assert.notStrictEqual(document.activeElement, gearNow(), 'a dialog in front keeps the keyboard from the gear behind it');
assert.notStrictEqual(document.activeElement, tickOf('Studio'), 'and from the device’s tick');

// The keyboard elsewhere is never moved: collapsing a row leaves an outside control alone.
const elsewhere = makeNode('button');
elsewhere.focus();
state = peerState(true, 'Studio monitor', 'peer-a');
state.audio.remote.route = [{ id: 'spk1', vol: 0.5 }];
mixer.update(state);
assert.strictEqual(document.activeElement, elsewhere, 'a collapse never moves the keyboard that was elsewhere');

// ---- This computer's Play on checkbox and system volume: their row is reparented into a new
// section on every rebuild, which blurs them, but both keep their node, state and focus. ----
const selfRow = () => walk(mixer.el).find((n) => n.className && n.className.split(' ').includes('smx-self'));
const selfOf = (type) => walk(selfRow()).find((n) => n.tag === 'input' && n.getAttribute('type') === type);
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
const selfBox = selfOf('checkbox');
const selfRange = selfOf('range');
selfRange.value = '0.42';
selfBox.focus();
assert.strictEqual(document.activeElement, selfBox, 'the stub browser focuses this computer’s Play on checkbox');
state = peerState(true, 'Studio monitor', 'peer-a');
state.audio.remote.outs.push(speaker('spk5', 'Thunderbolt'));
mixer.update(state);
assert.strictEqual(selfOf('checkbox'), selfBox, 'the self checkbox is the same kept node');
assert.strictEqual(document.activeElement, selfBox, 'the reparented self checkbox keeps the focus');
selfRange.focus();
assert.strictEqual(document.activeElement, selfRange, 'the stub browser focuses the system volume');
state = peerState(true, 'Studio monitor', 'peer-a');
state.audio.remote.outs.push(speaker('spk6', 'Virtual'));
mixer.update(state);
assert.strictEqual(selfOf('range'), selfRange, 'the system volume is the same kept node');
assert.strictEqual(document.activeElement, selfRange, 'the reparented system volume keeps the focus');
assert.strictEqual(selfRange.value, '0.42', 'the system volume keeps its value across the reparent');

// ---- Multi-device: focus stays with its own edge and speaker across a rebuild; the Direct
// sentinel plays no part there. ----
const meshState = () => ({
  link: { state: 'connected' },
  peer: { name: 'Studio', os: 'mac' },
  audio: {
    edges: [
      { id: 'dev-a', name: 'Alpha', os: 'mac', sendOn: true, recvOn: false,
        remote: { choose: true, custom: true, outs: [speaker('spk1', 'Desk speakers'), speaker('spk2', 'Studio monitor')], route: [{ id: 'spk1', vol: 0.5, delay: 0 }, { id: 'spk2', vol: 0.8, delay: 120 }] } },
      { id: 'dev-b', name: 'Beta', os: 'win', sendOn: true, recvOn: false,
        remote: { choose: true, custom: true, outs: [speaker('spk1', 'Desk speakers')], route: [{ id: 'spk1', vol: 0.4, delay: 0 }] } },
    ],
  },
});
state = meshState();
mixer.update(state);
const meshVol = control('Volume: Studio monitor');
meshVol.focus();
assert.strictEqual(document.activeElement, meshVol, 'the stub browser focuses the mesh speaker volume');
const routesBeforeMesh = routes.length;
state = meshState();
state.audio.edges[0].remote.outs.push(speaker('spk3', 'USB speakers'));
state.audio.edges[0].remote.route.push({ id: 'spk3', vol: 1, delay: 0 });
mixer.update(state);
const meshVolAfter = control('Volume: Studio monitor');
assert.notStrictEqual(meshVolAfter, meshVol, 'the added speaker rebuilt the edge’s row');
assert.strictEqual(document.activeElement, meshVolAfter, 'a mesh edge keeps its own speaker’s focus');
assert.strictEqual(routes.length, routesBeforeMesh, 'restoring mesh focus sends no route');

// ---- A slider's delayed commit (150 ms for volume, 200 ms for delay) is bound to the row and the
// device that made it: a peer change inside that hold never writes the old peer's value to the new.
// A live row still commits, and onto the route as it is then, not a snapshot of the drag.
const clock = [];
let clockId = 0;
const realSet = globalThis.setTimeout;
const realClear = globalThis.clearTimeout;
const fakeClock = () => {
  globalThis.setTimeout = (fn, ms) => { const id = ++clockId; clock.push({ id, fn, ms }); return id; };
  globalThis.clearTimeout = (id) => { const i = clock.findIndex((x) => x.id === id); if (i >= 0) clock.splice(i, 1); };
};
const realClock = () => { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; clock.length = 0; };
const tick = (ms) => { for (const x of clock.filter((x) => x.ms <= ms)) { clock.splice(clock.indexOf(x), 1); x.fn(); } };

fakeClock();
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
const pendingVol = control('Volume: Studio monitor');
pendingVol.value = '0.47';
pendingVol.oninput();
control('Sync: Studio monitor').onclick();
const pendingDelay = control('Delay: Studio monitor');
pendingDelay.value = '150';
pendingDelay.oninput();
const beforePending = routes.length;
state = peerState(true, 'Studio monitor', 'peer-b'); // same speakers, another device
mixer.update(state);
tick(200);
assert.strictEqual(routes.length, beforePending, 'a pending volume or delay never lands on another peer');

// The same row, still live: the commit lands, onto the live route.
mixer.update(peerState(true, 'Studio monitor', 'peer-b'));
const liveVol = control('Volume: Studio monitor');
liveVol.value = '0.33';
liveVol.oninput();
const next = peerState(true, 'Studio monitor', 'peer-b');
next.audio.remote.route = [{ id: 'spk1', vol: 0.2, delay: 0 }, { id: 'spk2', vol: 0.8, delay: 120 }];
mixer.update(next);
const beforeLive = routes.length;
tick(150);
realClock();
assert.strictEqual(routes.length, beforeLive + 1, 'a live row still commits once');
assert.deepStrictEqual(routes[routes.length - 1].outs,
  [{ id: 'spk1', vol: 0.2, delay: 0 }, { id: 'spk2', vol: 0.33, delay: 120 }], 'the commit applies to the live route');

// A real drop rebuilds the row, so a pending edit is dropped rather than attempted, whether the
// same peer reconnects or a different one follows.
fakeClock();
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
const dropVol = control('Volume: Studio monitor');
dropVol.value = '0.61';
dropVol.oninput();
state = peerState(true, 'Studio monitor', 'peer-a');
state.client = null;
state.audio.remote = null;
mixer.update(state);
state = peerState(true, 'Studio monitor', 'peer-a'); // the same peer reconnects
mixer.update(state);
const beforeDropCommit = routes.length;
tick(150);
assert.strictEqual(routes.length, beforeDropCommit, 'a pending edit from the row a drop retired is dropped');

// A different peer after the drop retires the row: its pending edit is dropped.
state = peerState(true, 'Studio monitor', 'peer-a');
mixer.update(state);
const otherVol = control('Volume: Studio monitor');
otherVol.value = '0.42';
otherVol.oninput();
state = peerState(true, 'Studio monitor', 'peer-a');
state.client = null;
state.audio.remote = null;
mixer.update(state);
state = peerState(true, 'Studio monitor', 'peer-b');
mixer.update(state);
const beforeOtherCommit = routes.length;
tick(150);
realClock();
assert.strictEqual(routes.length, beforeOtherCommit, 'a different peer after the drop never gets the edit');

// The same device, but the rows were rebuilt for a new speaker: the pending edit dies with its row.
fakeClock();
state = peerState(true, 'Studio monitor', 'peer-b');
mixer.update(state);
const rebuiltVol = control('Volume: Studio monitor');
rebuiltVol.value = '0.21';
rebuiltVol.oninput();
const beforeRebuild = routes.length;
state = peerState(true, 'Studio monitor', 'peer-b');
state.audio.remote.outs.push(speaker('spk3', 'USB speakers'));
mixer.update(state);
tick(150);
realClock();
assert.strictEqual(routes.length, beforeRebuild, 'a pending edit from a rebuilt row is dropped');

// ---- This device's own extra speakers (From): a local speaker rename refreshes the row in place,
// like a remote one, while a real topology change still rebuilds it. Synthetic outputs only: no
// device, no playback. ----
(async () => {
  const ownState = (outs) => ({
    link: { state: 'connected' },
    peer: { name: 'Studio', os: 'mac' },
    audio: { send: true, receive: false, own: { mode: 'custom', outs } },
  });
  // The mixer's own-box is the first .smx-outs: the self section is listed before every device.
  const ownBox = () => walk(mixer.el).find((n) => n.className && n.className.split(' ').includes('smx-outs'));
  const ownSpeakerRows = () => {
    const box = ownBox();
    return (box.children || [])
      .filter((n) => n.className && n.className.split(' ').includes('smx-out'))
      .map((row) => {
        const line = row.children.find((c) => c.className && c.className.split(' ').includes('smx-line'));
        const oname = line.children.find((c) => c.className && c.className.split(' ').includes('smx-oname'));
        if (!oname) return null;
        const check = line.children.find((c) => c.className && c.className.split(' ').includes('smx-check'));
        const volEl = row.children.find((c) => c.className && c.className.split(' ').includes('smx-vol'));
        const range = volEl.children.find((c) => c.className && c.className.split(' ').includes('smx-range'));
        const gear = volEl.children.find((c) => c.tag === 'button');
        const syncRow = box.children.find((n) => n.getAttribute && n.getAttribute('id') === gear.getAttribute('aria-controls'));
        const delay = syncRow.children.find((c) => c.tag === 'input');
        return { row, oname, check, range, gear, delay, syncRow };
      })
      .filter(Boolean);
  };

  state = ownState([{ id: 'spk2', vol: 0.6, delay: 40 }]);
  mixer.update(state);
  await deviceChanges[0](); // re-read the synthetic outputs: spk1 is the default, spk2 and spk3 are extras

  const own = ownSpeakerRows();
  assert.strictEqual(own.length, 2, 'one row per extra speaker on this device');
  assert.strictEqual(selfOf('range').getAttribute('aria-label'), 'Volume: Desk speakers', 'this computer’s system volume names the speaker it plays on');
  ['Studio display', 'Bluetooth headset'].forEach((name, i) => {
    const x = own[i];
    assert.strictEqual(x.oname.textContent, name, `this device's speaker ${i} shows its name`);
    assert.strictEqual(x.check.getAttribute('aria-label'), 'Play on ' + name, `this device's tick ${i} names its action and speaker`);
    assert.strictEqual(x.range.getAttribute('aria-label'), 'Volume: ' + name, `this device's volume ${i} names its action and speaker`);
    assert.strictEqual(x.delay.getAttribute('aria-label'), 'Delay: ' + name, `this device's delay ${i} names its action and speaker`);
    assert.strictEqual(x.gear.getAttribute('aria-label'), 'Sync: ' + name, `this device's gear ${i} names its action and speaker`);
  });

  // Open the first extra speaker's disclosure and start dragging its volume.
  const before = own[0];
  before.gear.onclick();
  assert.strictEqual(before.syncRow.hidden, false, 'the gear opens its delay row');
  assert.strictEqual(before.gear.getAttribute('aria-expanded'), 'true', 'the open gear says expanded');
  before.range.value = '0.7';
  before.range.oninput();
  const ownCallsBeforeRename = ownCalls.length;

  // Rename that speaker: same id, so the row must be kept and every name refreshed.
  ownDevices[2].label = 'Studio monitor';
  await deviceChanges[0]();
  const after = ownSpeakerRows()[0];
  assert.strictEqual(after.row, before.row, 'the local rename keeps the row');
  assert.strictEqual(after.check, before.check, 'the local rename keeps the tick');
  assert.strictEqual(after.range, before.range, 'the local rename keeps the volume');
  assert.strictEqual(after.gear, before.gear, 'the local rename keeps the gear');
  assert.strictEqual(after.delay, before.delay, 'the local rename keeps the delay');
  assert.strictEqual(after.range.value, '0.7', 'a slider mid-drag keeps its value');
  assert.strictEqual(after.oname.textContent, 'Studio monitor', 'the visible name follows the local rename');
  assert.strictEqual(after.check.getAttribute('aria-label'), 'Play on Studio monitor', 'the tick follows the local rename');
  assert.strictEqual(after.range.getAttribute('aria-label'), 'Volume: Studio monitor', 'the volume follows the local rename');
  assert.strictEqual(after.delay.getAttribute('aria-label'), 'Delay: Studio monitor', 'the delay follows the local rename');
  assert.strictEqual(after.gear.getAttribute('aria-label'), 'Sync: Studio monitor', 'the gear follows the local rename');
  assert.strictEqual(after.syncRow.hidden, false, 'the open disclosure stays open across the rename');
  assert.strictEqual(after.gear.getAttribute('aria-expanded'), 'true', 'the gear stays expanded across the rename');
  assert.strictEqual(ownCalls.length, ownCallsBeforeRename, 'the local rename sends no route');

  // A real topology change (a speaker removed) still rebuilds the rows, collapsed.
  ownDevices.splice(3, 1);
  await deviceChanges[0]();
  const rebuilt = ownSpeakerRows();
  assert.strictEqual(rebuilt.length, 1, 'the removed speaker drops its row');
  assert.notStrictEqual(rebuilt[0].row, after.row, 'a topology change rebuilds the rows');
  assert.strictEqual(rebuilt[0].syncRow.hidden, true, 'the rebuilt disclosure starts collapsed');
  assert.strictEqual(rebuilt[0].gear.getAttribute('aria-expanded'), 'false', 'the rebuilt gear starts collapsed');

  // Focus across that rebuild: the focused speaker survives an add (same id), so it keeps the
  // keyboard, the new speaker never takes it, and no route is sent.
  rebuilt[0].range.focus();
  const ownCallsBeforeAdd = ownCalls.length;
  ownDevices.push({ kind: 'audiooutput', deviceId: 'spk4', label: 'USB speakers' });
  await deviceChanges[0]();
  const afterAdd = ownSpeakerRows();
  assert.strictEqual(afterAdd.length, 2, 'the added speaker adds a row');
  assert.notStrictEqual(afterAdd[0].range, rebuilt[0].range, 'the add rebuilds the rows');
  assert.strictEqual(document.activeElement, afterAdd[0].range, 'focus returns to the same speaker’s volume after the add');
  assert.strictEqual(afterAdd[0].oname.textContent, 'Studio monitor', 'it is the same speaker, not the new one');
  assert.strictEqual(ownCalls.length, ownCallsBeforeAdd, 'restoring focus sends no route');

  // ---- The periodic system-volume read follows the system while the slider only has the keyboard
  // (the volume keys may have moved it, and an arrow key steps from the value shown), and leaves it
  // alone while the person is moving it. ----
  let sysReads = 0;
  let sysNow = 0.9;
  UI.api.soundVolume = () => { sysReads++; return Promise.resolve({ volume: sysNow }); };
  mixer.el.offsetParent = {}; // the page is shown, so render may poll the system volume
  const realNow = Date.now;
  Date.now = () => realNow() + 1e7;
  selfOf('range').focus();
  mixer.update(state);
  await Promise.resolve();
  assert.strictEqual(sysReads, 1, 'the refresh read the system volume');
  assert.strictEqual(selfOf('range').value, '0.9', 'a focused system volume follows the volume keys');
  assert.strictEqual(document.activeElement, selfOf('range'), 'following the system keeps the keyboard on the slider');
  selfOf('range').value = '0.3';
  selfOf('range').oninput();
  sysNow = 0.7;
  Date.now = () => realNow() + 2e7;
  mixer.update(state);
  await Promise.resolve();
  assert.strictEqual(sysReads, 2, 'the next refresh read it again');
  assert.strictEqual(selfOf('range').value, '0.3', 'a system volume being moved is not refilled under the person');
  Date.now = realNow;
  mixer.el.offsetParent = null;

  console.log('ok: Sync gear disclosure, speaker control names, this device speaker refresh and focus across a rebuild');
})().catch((e) => { console.error(e); process.exitCode = 1; });
