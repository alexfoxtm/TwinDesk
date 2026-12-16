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
    dispatch(type, ev = {}) { for (const fn of (listeners.get(type) || []).slice()) fn({ type, ...ev }); },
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

// The value a screen reader hears is the time gone and the whole track, not 250 of 1000.
assert.strictEqual(seek.attrs['aria-valuetext'], '0:05 / 0:20', 'seek reads the time gone and the total');
// The volume reads the phone's level as a percentage, not 40 of 100.
assert.strictEqual(vol.attrs['aria-valuetext'], '40%', 'volume reads a percentage');

// A pointer drag: the readout follows the thumb, the drag guard still holds the bar, and change routes.
seek.dispatch('pointerdown');
seek.value = '500';
seek.dispatch('input');
assert.strictEqual(seek.attrs['aria-valuetext'], '0:10 / 0:20', 'seek reads the dragged time and total');
card.update(state({ ...track, position: 15000 }));
assert.strictEqual(seek.value, '500', 'a state push does not move the bar under a drag');
seek.dispatch('pointerup');
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 10000 }], 'change still asks the phone to seek');
assert.strictEqual(seek.attrs['aria-valuetext'], '0:10 / 0:20', 'seek keeps the readout after change');

// Volume: the readout follows, and the debounced device command still routes.
vol.dispatch('pointerdown');
vol.value = '70';
vol.dispatch('input');
assert.strictEqual(vol.attrs['aria-valuetext'], '70%', 'volume reads the dragged percentage');
assert.strictEqual(device.length, 0, 'the volume command waits for the debounce');
timeouts[timeouts.length - 1]();
assert.deepStrictEqual(device, [{ do: 'volume', stream: 'media', level: 0.7 }], 'volume still asks the phone');
vol.dispatch('pointerup');
vol.dispatch('change');

// A track replaced under a pointer drag keeps the drag's owner: the bar shows the replacement at
// once, but the continued input neither reads out nor seeks it, and the release sends nothing.
const A = { ...track, app: 'a.app', title: 'A', duration: 20000, position: 10000 };
const B = { ...track, app: 'b.app', title: 'B', duration: 180000, position: 30000 };
card.update(state(A, { volume: 0.8 }, 'phone-a'));
sent.length = 0;
seek.dispatch('pointerdown');
seek.value = '500';
seek.dispatch('input');
assert.strictEqual(seek.attrs['aria-valuetext'], '0:10 / 0:20', 'a drag on A reads A’s time and total');
card.update(state(B, { volume: 0.8 }, 'phone-a'));
assert.strictEqual(seek.value, '167', 'the replacement repaints over the stale drag');
const bReadout = seek.attrs['aria-valuetext'];
assert.strictEqual(bReadout, '0:30 / 3:00', 'the replacement reads its own time and total');
seek.value = '800';
seek.dispatch('input');
assert.strictEqual(seek.value, '167', 'continued pointer input puts the bar back to the replacement');
assert.strictEqual(seek.attrs['aria-valuetext'], bReadout, 'continued pointer input does not adopt the replacement');
seek.dispatch('pointerup');
seek.dispatch('change');
assert.deepStrictEqual(sent, [], 'releasing the old drag does not seek the replacement');

// A fresh keyboard gesture belongs to the replacement and seeks normally.
seek.dispatch('keydown');
seek.value = '500';
seek.dispatch('input');
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 90000 }], 'a fresh keyboard gesture on the replacement seeks');

// A cancelled drag ends its ownership: the next input belongs to the current track again.
seek.dispatch('pointerdown');
seek.value = '250';
seek.dispatch('input');
seek.dispatch('pointercancel');
card.update(state(A, { volume: 0.8 }, 'phone-a'));
sent.length = 0;
seek.value = '500';
seek.dispatch('input');
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 10000 }], 'after a cancel a new gesture seeks the current track');

// A release with no input since the replacement is stale too.
card.update(state(B, { volume: 0.8 }, 'phone-a'));
seek.value = '500';
seek.dispatch('input');
card.update(state(A, { volume: 0.8 }, 'phone-a'));
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 10000 }], 'a release with no input since the replacement sends nothing');

// The track goes away under a drag: the release sends nothing and a returning track paints itself.
card.update(state(A, { volume: 0.8 }, 'phone-a'));
seek.dispatch('pointerdown');
seek.value = '250';
seek.dispatch('input');
card.update(state(null, { volume: 0.8 }, 'phone-a'));
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 10000 }], 'with no track a release sends nothing');
card.update(state(A, { volume: 0.8 }, 'phone-a'));
assert.strictEqual(seek.value, '500', 'a returning track paints its own position');

// A volume drag belongs to the phone it began on: after a replacement the continued input
// schedules nothing, the old debounce is dropped, and a fresh gesture on the new phone sends.
card.update(state(A, { volume: 0.8 }, 'phone-a'));
device.length = 0;
vol.dispatch('pointerdown');
vol.value = '80';
vol.dispatch('input');
const staleVol = timeouts[timeouts.length - 1];
card.update(state(A, { volume: 0.2 }, 'phone-b'));
assert.strictEqual(vol.value, '20', 'the replaced phone shows its own level at once');
const timeoutsAfterReplace = timeouts.length;
vol.value = '90';
vol.dispatch('input');
assert.strictEqual(timeouts.length, timeoutsAfterReplace, 'continued pointer input schedules nothing on the new phone');
assert.strictEqual(vol.attrs['aria-valuetext'], '20%', 'continued pointer input does not read out a level for the new phone');
staleVol();
assert.deepStrictEqual(device, [], 'the replaced phone gets no stale level');
vol.dispatch('pointerup');
vol.dispatch('change');
vol.dispatch('keydown');
vol.value = '30';
vol.dispatch('input');
timeouts[timeouts.length - 1]();
assert.deepStrictEqual(device, [{ do: 'volume', stream: 'media', level: 0.3 }], 'a fresh gesture on the new phone sends its own level');

// The phone goes away with a level pending: it is dropped, and a late input has no owner to send for.
vol.dispatch('pointerdown');
vol.value = '60';
vol.dispatch('input');
const goneVol = timeouts[timeouts.length - 1];
card.update(state(null, { volume: 0.6 }, 'phone-b'));
goneVol();
assert.strictEqual(device.length, 1, 'a pending level is dropped when the phone goes away');
const timeoutsWithoutOwner = timeouts.length;
vol.value = '55';
vol.dispatch('input');
assert.strictEqual(timeouts.length, timeoutsWithoutOwner, 'a late volume input in the old drag schedules nothing');
vol.dispatch('change');
vol.value = '55';
vol.dispatch('input');
assert.strictEqual(timeouts.length, timeoutsWithoutOwner, 'a volume input with no owner schedules nothing');
assert.strictEqual(device.length, 1, 'a volume input with no owner sends nothing');

// A modifier is not a keyboard gesture: Shift held during a stale pointer drag must not hand it
// to the replacement (only a key that moves a range input does).
card.update(state(A, { volume: 0.8 }, 'phone-a'));
seek.dispatch('pointerdown');
seek.value = '500';
seek.dispatch('input');
card.update(state(B, { volume: 0.8 }, 'phone-a'));
sent.length = 0;
seek.dispatch('keydown', { key: 'Shift' });
seek.value = '700';
seek.dispatch('input');
seek.dispatch('change');
assert.deepStrictEqual(sent, [], 'Shift during a stale pointer drag never seeks the replacement');

// A cancelled pointer ends the drag, so the bar follows the track again instead of freezing.
card.update(state(A, { volume: 0.8 }, 'phone-a'));
seek.dispatch('pointerdown');
seek.value = '400';
seek.dispatch('input');
seek.dispatch('pointercancel');
card.update(state({ ...A, position: 15000 }, { volume: 0.8 }, 'phone-a'));
assert.strictEqual(seek.value, '750', 'after a pointercancel the bar follows the track again');

// The browser sends pointerup before change, and sends no change at all when the value did not
// move. A pointerup must end the pointer gesture either way, or the next key is stranded.
card.update(state(A, { volume: 0.8 }, 'phone-a'));
sent.length = 0;
seek.dispatch('pointerdown');
seek.value = '250';
seek.dispatch('input');
seek.dispatch('pointerup');
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 5000 }], 'change after pointerup still seeks the same track');
card.update(state(B, { volume: 0.8 }, 'phone-a'));
seek.dispatch('pointerdown');
seek.value = '500';
seek.dispatch('input');
card.update(state(A, { volume: 0.8 }, 'phone-a'));
sent.length = 0;
seek.dispatch('pointerup');
seek.dispatch('change');
assert.deepStrictEqual(sent, [], 'change after pointerup still sends nothing for a stale drag');
card.update(state(B, { volume: 0.8 }, 'phone-a'));
seek.dispatch('pointerdown');
card.update(state(A, { volume: 0.8 }, 'phone-a'));
seek.dispatch('pointerup'); // no change follows: the value did not move
sent.length = 0;
seek.dispatch('keydown', { key: 'ArrowRight' });
seek.value = '500';
seek.dispatch('input');
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 10000 }], 'a pointerup with no change does not strand the next key');

// The same for the volume: the held pointer cannot leave the thumb at the replaced phone's
// level, the release puts it back, and the next key acts on the replacement's level.
card.update(state(A, { volume: 0.5 }, 'phone-a'));
device.length = 0;
vol.dispatch('pointerdown');
vol.value = '90';
vol.dispatch('input');
card.update(state(B, { volume: 0.2 }, 'phone-a'));
assert.strictEqual(vol.value, '20', 'the replacement shows its own level');
vol.value = '90';
vol.dispatch('input');
assert.strictEqual(vol.value, '20', 'a stale pointer input puts the thumb back');
assert.strictEqual(vol.attrs['aria-valuetext'], '20%', 'and its readout');
vol.dispatch('pointerup');
vol.dispatch('change');
assert.strictEqual(vol.value, '20', 'the stale release keeps it');
vol.dispatch('keydown', { key: 'ArrowUp' });
vol.value = '21';
vol.dispatch('input');
timeouts[timeouts.length - 1]();
assert.deepStrictEqual(device, [{ do: 'volume', stream: 'media', level: 0.21 }], 'the next key acts on the replacement’s level');

// A volume pointerup with no change ends the pointer gesture too.
card.update(state(A, { volume: 0.5 }, 'phone-a'));
device.length = 0;
vol.dispatch('pointerdown');
card.update(state(B, { volume: 0.2 }, 'phone-a'));
vol.dispatch('pointerup');
vol.dispatch('keydown', { key: 'ArrowUp' });
vol.value = '21';
const beforeUp = timeouts.length;
vol.dispatch('input');
assert.strictEqual(timeouts.length, beforeUp + 1, 'a volume pointerup with no change schedules the next key');
timeouts[beforeUp]();
assert.deepStrictEqual(device, [{ do: 'volume', stream: 'media', level: 0.21 }], 'a volume pointerup with no change does not strand the next key');

// A cancelled volume drag also ends its ownership: the next key starts from the shown level.
card.update(state(A, { volume: 0.5 }, 'phone-a'));
device.length = 0;
vol.dispatch('pointerdown');
vol.value = '90';
vol.dispatch('input');
card.update(state(B, { volume: 0.2 }, 'phone-a'));
vol.value = '90';
vol.dispatch('input');
vol.dispatch('pointercancel');
vol.dispatch('keydown', { key: 'ArrowUp' });
vol.value = '21';
const beforeCancel = timeouts.length;
vol.dispatch('input');
assert.strictEqual(timeouts.length, beforeCancel + 1, 'after a volume cancel the next key schedules');
timeouts[beforeCancel]();
assert.deepStrictEqual(device, [{ do: 'volume', stream: 'media', level: 0.21 }], 'after a volume cancel the next key starts from the shown level');

// A moving key pressed while the pointer still holds the thumb must not move the native thumb
// (so the browser sends no input or change from it), and a change that arrives anyway must not
// hand the held drag to the replacement.
card.update(state(A, { volume: 0.8 }, 'phone-a'));
sent.length = 0;
seek.dispatch('pointerdown');
seek.value = '500';
seek.dispatch('input');
card.update(state(B, { volume: 0.8 }, 'phone-a'));
let prevented = 0;
seek.dispatch('keydown', { key: 'ArrowRight', preventDefault: () => { prevented++; } });
assert.strictEqual(prevented, 1, 'a moving key during a pointer drag is kept from moving the thumb');
seek.value = '700';
seek.dispatch('input');
seek.dispatch('change'); // the change that key would have sent
seek.value = '800';
seek.dispatch('input'); // the pointer keeps moving
seek.dispatch('pointerup');
seek.dispatch('change');
assert.deepStrictEqual(sent, [], 'a key and change during a held drag do not hand it to the replacement');

// The same on the volume slider.
card.update(state(A, { volume: 0.5 }, 'phone-a'));
device.length = 0;
vol.dispatch('pointerdown');
vol.value = '80';
vol.dispatch('input');
card.update(state(B, { volume: 0.2 }, 'phone-a'));
prevented = 0;
vol.dispatch('keydown', { key: 'ArrowUp', preventDefault: () => { prevented++; } });
assert.strictEqual(prevented, 1, 'a moving key during a volume drag is kept from moving the thumb');
vol.value = '90';
vol.dispatch('input');
vol.dispatch('change');
const afterHeldChange = timeouts.length;
vol.value = '95';
vol.dispatch('input');
vol.dispatch('pointerup');
vol.dispatch('change');
assert.strictEqual(timeouts.length, afterHeldChange, 'continued input in a held volume drag schedules nothing');
assert.deepStrictEqual(device, [], 'a key and change during a held volume drag do not send the replacement a level');

// A pointer that comes back to where it started and lifts sends no change: the bar must not stay
// frozen holding the old thumb.
card.update(state(A, { volume: 0.8 }, 'phone-a'));
seek.dispatch('pointerdown');
seek.value = '400';
seek.dispatch('input');
seek.value = '500'; // back to the track's own position
seek.dispatch('input');
seek.dispatch('pointerup'); // no change follows
timeouts[timeouts.length - 1](); // the deferred check
card.update(state({ ...A, position: 15000 }, { volume: 0.8 }, 'phone-a'));
assert.strictEqual(seek.value, '750', 'a pointerup with no change lets the bar follow the track again');

// The deferred check must not put the bar back under a change that is still coming.
card.update(state(A, { volume: 0.8 }, 'phone-a'));
sent.length = 0;
seek.dispatch('pointerdown');
seek.value = '250';
seek.dispatch('input');
seek.dispatch('pointerup');
const upTimer = timeouts[timeouts.length - 1];
seek.dispatch('change');
upTimer(); // it runs after the change: it must do nothing
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 5000 }], 'the deferred pointerup check does not overwrite a pending change');

// A newline inside a title or an artist is not a field separator: these are two tracks, so the
// sliders and the pending volume command belong to the second one.
const NL1 = { ...track, app: 'n.app', title: 'Part 1\nLive', artist: 'Artist', album: 'Same', duration: 20000, position: 1000 };
const NL2 = { ...track, app: 'n.app', title: 'Part 1', artist: 'Live\nArtist', album: 'Same', duration: 20000, position: 9000 };
card.update(state(NL1, { volume: 0.4 }, 'phone-a'));
device.length = 0;
vol.dispatch('pointerdown');
vol.value = '80';
vol.dispatch('input');
const nlPending = timeouts[timeouts.length - 1];
card.update(state(NL2, { volume: 0.2 }, 'phone-a'));
assert.strictEqual(vol.value, '20', 'a newline in another field still shows as a new track');
nlPending();
assert.deepStrictEqual(device, [], 'a newline in a title does not make a different track look the same');
vol.dispatch('pointerup');
vol.dispatch('change');

// A key's change while the pointer still holds the thumb, on the track it began on (so it is not
// stale yet), must keep the drag's generation: a track replaced afterwards is not handed the
// continued pointer input, its pointerup or its change. Either release ordering is driven here.
card.update(state(A, { volume: 0.8 }, 'phone-a'));
sent.length = 0;
seek.dispatch('pointerdown');
seek.value = '500';
seek.dispatch('input');
seek.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} });
seek.value = '600';
seek.dispatch('input');
seek.dispatch('change'); // A is still current, so this change is not stale
sent.length = 0; // the same-track key change may seek A; nothing after it may reach B
card.update(state(B, { volume: 0.8 }, 'phone-a'));
seek.value = '700';
seek.dispatch('input');
seek.dispatch('pointerup');
seek.dispatch('change');
assert.deepStrictEqual(sent, [], 'a same-track key change does not hand the held seek drag to a later replacement');

// The same on the volume slider.
card.update(state(A, { volume: 0.5 }, 'phone-a'));
device.length = 0;
vol.dispatch('pointerdown');
vol.value = '80';
vol.dispatch('input');
vol.dispatch('keydown', { key: 'ArrowUp', preventDefault() {} });
vol.value = '85';
vol.dispatch('input');
vol.dispatch('change'); // A is still current
card.update(state(B, { volume: 0.2 }, 'phone-a'));
const beforeSameTrack = timeouts.length;
vol.value = '87';
vol.dispatch('input');
vol.dispatch('pointerup');
vol.dispatch('change');
assert.strictEqual(timeouts.length, beforeSameTrack, 'a same-track key change schedules nothing on a later replacement');
assert.deepStrictEqual(device, [], 'a same-track key change sends no level to a later replacement');

// The deferred pointerup check ends a drag that sent no change. A change that still arrives after
// it belongs to that ended gesture: it must not seek the current track, and a fresh key after it
// still does.
card.update(state(A, { volume: 0.8 }, 'phone-a'));
sent.length = 0;
seek.dispatch('pointerdown');
seek.value = '250';
seek.dispatch('input');
seek.dispatch('pointerup'); // no change yet
timeouts[timeouts.length - 1](); // the deferred check
seek.dispatch('change'); // the old gesture's change, late
assert.deepStrictEqual(sent, [], 'a change after the deferred check does not seek');
seek.dispatch('keydown', { key: 'ArrowRight' });
seek.value = '500';
seek.dispatch('input');
seek.dispatch('change');
assert.deepStrictEqual(sent, [{ a: 'seek', pos: 10000 }], 'a fresh key after the deferred check seeks normally');

// No new controls and no automatic announcements: two sliders, and nothing live.
assert.strictEqual(nodes.filter((n) => n.tag === 'input').length, 2, 'no new input controls');
assert.ok(!nodes.some((n) => n.attrs['aria-live']), 'no live region announces tracks');

console.log('ui-nowplaying-a11y: ok');
