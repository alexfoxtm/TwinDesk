// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Clipboard and Notifications pages' Share and Receive switches in Multi-device with nothing connected: the
// real pickers (shared/ui-feed.js) over the real switches (pairsync-mesh.js, consent.js, mesh-edges.js). Off is
// every device's; on is only for the devices that had it on before and the one shown last, never for one
// switched off by itself. A pick in the Edit sheet is the person's own choice for each device.
// Run: node shared/test/ui-feed-away.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const { EventEmitter } = require('events');
const { FEATURES } = require('../../mac/pairsync.js');
const { pairSyncMesh } = require('../pairsync-mesh.js');
const { consent } = require('../consent.js');
const { meshEdges } = require('../mesh-edges.js');

const SOURCE = fs.readFileSync(require.resolve('../ui-feed.js'), 'utf8');
const clone = (o) => JSON.parse(JSON.stringify(o));
const IDS = ['B', 'C', 'D'];

// The page's document, as far as the pickers and the Edit sheet need one.
function el(tag, props = {}, children = []) {
  const node = {
    tag, attrs: {}, children: [], hidden: false, textContent: '',
    append(...n) { this.children.push(...n); }, replaceChildren(...n) { this.children = n; }, setAttribute() {},
    addEventListener() {}, remove() {}, close() {}, showModal() {},
    querySelector(sel) { return all(this).find((n) => n.tag === sel) || null; },
  };
  return Object.assign(node, props, { children: children.filter(Boolean) });
}
const all = (n) => [n, ...(n.children || []).flatMap(all)];

// This Mac with B, C and D paired; pairs: {B: {out, in}, …} for the feature. C was shown last, then all left.
function mac(feature, pairs, { pick = {}, last = 'C' } = {}) {
  const features = { [feature]: FEATURES[feature] };
  const x = { up: new Set(), wire: [], store: new Map(Object.entries(pick).map(([dir, v]) => [`td.pick.${feature}.${dir}`, JSON.stringify(v)])) };
  x.settings = { [feature]: { send: true, receive: true }, pairSync: Object.fromEntries(IDS.map((id) => [id, { [feature]: { ...pairs[id] }, values: {} }])) };
  const KEY = { out: 'send', in: 'receive' };
  x.start = () => {
    x.settings = clone(x.settings);
    const hub = x.hub = new EventEmitter();
    hub.selectedId = null;
    hub.peers = () => IDS.map((id) => ({ id, os: 'mac', name: id, connected: x.up.has(id), state: x.up.has(id) ? 'connected' : 'waiting' }));
    const welcome = [];
    const send = (id, m) => { if (!x.up.has(id)) return false; x.wire.push([id, clone(m)]); return true; };
    const bus = { on() {}, onPeer: (ev, fn) => ev === 'welcome' && welcome.push(fn), send, connectedIds: () => [...x.up] };
    x.ps = pairSyncMesh({
      bus, hub, features, values: {}, settings: () => x.settings, save() {}, setFeature: (f, dir, on) => { x.settings[f][KEY[dir]] = on; },
      setValue() {}, peerRole: () => 'guest', peerOs: () => 'mac',
    });
    x.consent = consent({ features, settings: () => x.settings, selectedId: () => hub.selectedId, send });
    const edges = meshEdges({
      bus, mesh: { known: () => IDS.map((id) => ({ id })), peers: () => [] }, selfId: 'A', consent: x.consent,
      features: [{ key: feature, dirs: { out: true, in: true } }], names: (id) => id, os: () => 'mac', connected: (id) => x.up.has(id),
    });
    x.select = (id) => { hub.selectedId = id; hub.emit('selected', id); };
    x.connect = (id) => { x.up.add(id); for (const fn of welcome) fn(id); if (!hub.selectedId) x.select(id); x.push(); };
    x.leave = (id) => { x.up.delete(id); if (hub.selectedId === id) x.select([...x.up][0] || null); x.push(); };
    const sw = {};
    const UI = {
      el, button: (text, onclick) => el('button', { text, onclick }),
      switch: (fn, { label }) => (sw[label] = { click: fn, set(on) { this.on = on; } }),
      api: {
        // as mac/mesh/ipc.js: the selected device's is the settings
        setConsent(id, f, dir, on) {
          if (id === hub.selectedId) x.settings[f][KEY[dir]] = on;
          else x.consent.set(id, f, dir, on);
          x.push();
        },
      },
    };
    const body = x.body = el('body');
    vm.runInNewContext(SOURCE, {
      UI, I18n: { t: (k) => k }, window: {}, setTimeout() {},
      document: { body, querySelector: () => ({}), createElementNS: () => el('svg') },
      localStorage: { getItem: (k) => x.store.get(k) || null, setItem: (k, v) => x.store.set(k, v) },
    });
    const picker = UI.dirPickers({
      feature, flat: (s) => ({ out: s[feature].send, in: s[feature].receive }),
      setFlat: (dir, on) => { x.settings[feature][KEY[dir]] = on; x.push(); }, shareLabel: 'out', receiveLabel: 'in',
    });
    x.edit = picker.edit;
    x.push = () => { x.ps.check(); picker.render({ [feature]: clone(x.settings[feature]), peers: hub.peers(), matrix: edges.view() }); };
    x.sw = sw;
    x.push();
  };
  x.has = (dir) => Object.fromEntries(IDS.map((id) => [id, x.consent.get(id, feature, dir)]));
  // What a click does is what the page then shows the other way round.
  x.click = (dir, on) => { assert.strictEqual(sw(x, dir), !on, `the page's switch can be turned ${on ? 'on' : 'off'}`); x.sw[dir].click(on); };
  x.start();
  if (last) { x.connect(last); x.leave(last); }
  x.wire.length = 0;
  return x;
}
const sw = (x, dir) => x.sw[dir].on;
const pair = (dir, on) => ({ out: true, in: true, [dir]: on });
const onsFor = (x, id) => Object.values(x.settings.pairAway[id] || {}).filter((e) => e.on === true).length;

for (const feature of ['clipboard', 'notifs']) for (const dir of ['out', 'in']) for (const restart of [false, true]) {
  const name = `${feature}.${dir}${restart ? ' over restarts' : ''}`;
  const click = (x, on) => { x.click(dir, on); if (restart) x.start(); };
  const some = (b, c, d) => ({ B: pair(dir, b), C: pair(dir, c), D: pair(dir, d) });

  // All devices (the default): B is off by itself, C and D are on, C was shown last.
  let x = mac(feature, some(false, true, true));
  for (let i = 0; i < 3; i++) {
    click(x, false);
    assert.deepStrictEqual(x.has(dir), { B: false, C: false, D: false }, `${name}: off is every device's`);
    click(x, true);
    assert.deepStrictEqual(x.has(dir), { B: false, C: true, D: true }, `${name}: on leaves B off`);
    assert.strictEqual(onsFor(x, 'B'), 0, `${name}: nothing waits for B`);
  }
  x.connect('B');
  assert.strictEqual(x.has(dir).B, false, `${name}: B is back, off`);
  assert.ok(!x.wire.some(([to, m]) => to === 'B' && (m.on === true || (m.all && m.all[feature][dir]))), `${name}: B isn't told on`);

  // Off here, on elsewhere (Overview: the flat switch alone): the same devices get it back.
  x = mac(feature, some(false, true, true));
  click(x, false);
  x.settings[feature][dir === 'out' ? 'send' : 'receive'] = true; x.push();
  assert.deepStrictEqual(x.has(dir), { B: false, C: true, D: true }, `${name}: the page's off is no device's own`);

  // One on, off everywhere: the one shown last.
  x = mac(feature, some(false, false, false));
  click(x, true);
  assert.deepStrictEqual(x.has(dir), { B: false, C: true, D: false }, `${name}: one on`);

  // The one shown last is off, D is on: the page shows on, the settings are off already. Off still reaches D.
  x = mac(feature, some(false, false, true));
  click(x, false);
  assert.deepStrictEqual(x.has(dir), { B: false, C: false, D: false }, `${name}: off though the settings are`);
  click(x, true);
  assert.deepStrictEqual(x.has(dir), { B: false, C: true, D: true }, `${name}: D had it on, C is shown`);

  // Chosen devices (Edit, saved): off is every device's; on is for those of them that had it on, or shown last.
  x = mac(feature, some(false, true, true), { pick: { [dir]: ['B', 'D'] } });
  click(x, false);
  assert.deepStrictEqual(x.has(dir), { B: false, C: false, D: false }, `${name}, chosen: off is every device's`);
  click(x, true);
  assert.deepStrictEqual(x.has(dir), { B: false, C: false, D: true }, `${name}, chosen: B is off by itself, C isn't chosen`);
  click(x, false); click(x, true);
  assert.deepStrictEqual(x.has(dir), { B: false, C: false, D: true }, `${name}, chosen: again`);
  x = mac(feature, some(false, false, false), { pick: { [dir]: ['B', 'C'] } });
  click(x, true);
  assert.deepStrictEqual(x.has(dir), { B: false, C: true, D: false }, `${name}, chosen: the one shown last`);
  // One of them switched off by itself since: not even the one shown last.
  x = mac(feature, some(true, true, true), { pick: { [dir]: ['B', 'C'] } });
  for (const id of ['B', 'C']) x.consent.set(id, feature, dir, false);
  x.push();
  click(x, false); click(x, true);
  assert.deepStrictEqual(x.has(dir), { B: false, C: false, D: false }, `${name}, chosen: switched off since`);

  // Edit is each device's own: All devices picked and saved there turns B on, and the page's off and on keeps it.
  x = mac(feature, some(false, true, true));
  x.edit(dir);
  all(x.body).find((n) => n.text === 'Save').onclick();
  if (restart) x.start();
  assert.deepStrictEqual(x.has(dir), { B: true, C: true, D: true }, `${name}: picked in Edit`);
  assert.strictEqual(onsFor(x, 'B'), 1, `${name}: and B is still told`);
  click(x, false); click(x, true);
  assert.deepStrictEqual(x.has(dir), { B: true, C: true, D: true }, `${name}: B had it on`);

  // With a device connected the page's switch is every device's, as ever.
  x = mac(feature, some(false, true, true));
  x.connect('C');
  x.click(dir, false);
  assert.deepStrictEqual(x.has(dir), { B: false, C: false, D: false }, `${name}: connected, off`);
  x.click(dir, true);
  assert.deepStrictEqual(x.has(dir), { B: true, C: true, D: true }, `${name}: connected, on`);
}

// A device connected just as the page's switch was clicked: off still reaches the others, on reaches nobody.
{
  const x = mac('clipboard', { B: pair('out', false), C: pair('out', true), D: pair('out', true) });
  x.connect('C');
  x.consent.set('*D', 'clipboard', 'out', false);
  x.consent.set('*B', 'clipboard', 'out', true);
  assert.deepStrictEqual(x.has('out'), { B: false, C: true, D: false });
  assert.deepStrictEqual(Object.keys(x.settings.pairSync), IDS);
}
console.log('ui-feed-away: ok');
