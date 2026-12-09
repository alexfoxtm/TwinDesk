// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Play one at a time (settings.audio.playOne): phone.media.ctl carries solo for Play and every Play/Pause
// while the setting is on (shared/nowplaying.js); the phone decides whether that toggle plays (PlayOne.kt).
// Missing or off: never. Pause, Next, Previous and Seek: never. The four audio sanitizers keep the key, and the
// Phone page's switch is hidden while its media controls are off (shared/ui-nowplaying.js).
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { NowPlaying } = require('../nowplaying.js');

const T = P.T;
const ROOT = path.join(__dirname, '..', '..');

function rig(audio) {
  const sent = [];
  const server = Object.assign(new EventEmitter(), { current: { os: P.OS.ANDROID }, sendToClient: (m) => sent.push(m) });
  const np = new NowPlaying({ server, cfg: () => audio });
  const playing = (on) => server.emit(`t:${T.PHONE_MEDIA}`, { app: 'com.example.music', title: 'Song', playing: on }, server.current);
  const ctl = (a, pos) => {
    sent.length = 0;
    np.control(a, pos);
    const m = sent.filter((x) => x.t === T.PHONE_MEDIA_CTL);
    assert.strictEqual(m.length, 1, `${a}: one phone.media.ctl`);
    return m[0];
  };
  return { np, playing, ctl };
}

// Off by default: a missing key sends no solo, a Play included.
{
  const r = rig({ phoneMedia: true });
  r.playing(false);
  for (const a of ['play', 'toggle', 'pause', 'next', 'prev']) assert.ok(!('solo' in r.ctl(a)), `missing playOne, ${a}: no solo`);
  assert.ok(!('solo' in r.ctl('seek', 5000)), 'missing playOne, seek: no solo');
}

// Off: no solo, and never solo:false.
{
  const r = rig({ phoneMedia: true, playOne: false });
  r.playing(false);
  for (const a of ['play', 'toggle']) assert.ok(!('solo' in r.ctl(a)), `playOne off, ${a}: no solo`);
  r.playing(true);
  assert.ok(!('solo' in r.ctl('toggle')), 'playOne off, toggle while playing:true: no solo');
  const m = rig({ phoneMedia: true });
  m.playing(true);
  assert.ok(!('solo' in m.ctl('toggle')), 'missing playOne, toggle while playing:true: no solo');
}

// Not exactly true (a hand-edited file): off.
{
  const r = rig({ phoneMedia: true, playOne: 'yes' });
  r.playing(false);
  assert.ok(!('solo' in r.ctl('play')), 'playOne not true: no solo');
}

// On: a starting command carries solo:true; nothing else carries it.
{
  const audio = { phoneMedia: true, playOne: true };
  const r = rig(audio);
  r.playing(false);
  assert.deepStrictEqual(r.ctl('play'), { t: T.PHONE_MEDIA_CTL, a: 'play', solo: true });
  assert.deepStrictEqual(r.ctl('toggle'), { t: T.PHONE_MEDIA_CTL, a: 'toggle', solo: true }, 'toggle while paused starts playback');
  assert.deepStrictEqual(r.ctl('pause'), { t: T.PHONE_MEDIA_CTL, a: 'pause' });
  assert.deepStrictEqual(r.ctl('next'), { t: T.PHONE_MEDIA_CTL, a: 'next' });
  assert.deepStrictEqual(r.ctl('prev'), { t: T.PHONE_MEDIA_CTL, a: 'prev' });
  assert.deepStrictEqual(r.ctl('seek', 1234.4), { t: T.PHONE_MEDIA_CTL, a: 'seek', pos: 1234 });

  r.playing(true);
  // Playing or buffering both arrive as playing:true; a toggle while buffering plays on the phone, so
  // every toggle carries solo and the phone decides (PlayOne.willPlay; PlayOneTest).
  assert.deepStrictEqual(r.ctl('toggle'), { t: T.PHONE_MEDIA_CTL, a: 'toggle', solo: true }, 'toggle while playing:true still carries solo');
  assert.deepStrictEqual(r.ctl('play'), { t: T.PHONE_MEDIA_CTL, a: 'play', solo: true }, 'play is play');

  // Nothing known yet (no phone.media): a toggle will play.
  const fresh = rig({ phoneMedia: true, playOne: true });
  assert.deepStrictEqual(fresh.ctl('toggle'), { t: T.PHONE_MEDIA_CTL, a: 'toggle', solo: true });

  // Read when sent: turning it off takes effect on the next Play.
  audio.playOne = false;
  r.playing(false);
  assert.ok(!('solo' in r.ctl('play')), 'turned off: no solo');
}

// Not a phone (a computer on the link): nothing sent, as before.
{
  const sent = [];
  const server = Object.assign(new EventEmitter(), { current: { os: 'mac' }, sendToClient: (m) => sent.push(m) });
  new NowPlaying({ server, cfg: () => ({ playOne: true }) }).control('play');
  assert.strictEqual(sent.length, 0);
}

// Every audio sanitizer that lists phoneMedia lets playOne through, beside it.
for (const f of ['mac/ipc.js', 'mac/mesh/ipc.js']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.ok(/phoneMedia: bool, playOne: bool,/.test(src), `${f}: playOne: bool beside phoneMedia`);
}
for (const f of ['windows/settings.js', 'linux/settings.js']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.ok(/phoneMedia: bool\(audio\.phoneMedia, false\),\s*\n\s*playOne: bool\(audio\.playOne, false\),/.test(src), `${f}: playOne: bool(audio.playOne, false) beside phoneMedia`);
}
// windows/ and linux/settings.js normalize(): missing or not a boolean → false; true kept.
for (const f of ['windows', 'linux']) {
  const { normalize } = require(`../../${f}/settings.js`);
  assert.strictEqual(normalize({ audio: {} }).audio.playOne, false, `${f}: missing → false`);
  assert.strictEqual(normalize({}).audio.playOne, false, `${f}: no audio → false`);
  assert.strictEqual(normalize({ audio: { playOne: 'yes' } }).audio.playOne, false, `${f}: not a boolean → false`);
  assert.strictEqual(normalize({ audio: { playOne: true } }).audio.playOne, true, `${f}: true kept`);
}

// The switch: next to Media controls on the Phone page, in General and in the Audio tab's phone card,
// hidden while those controls are off, shown off unless playOne is true.
{
  const made = [];
  const node = (kind, label, hint, kids) => ({ kind, label, hint, kids: kids || [], hidden: false, setHint(h) { this.hint = h; } });
  global.localStorage = { getItem: () => null, setItem: () => {} };
  global.window = { dispatchEvent: () => {} };
  global.Event = class { constructor(n) { this.type = n; } };
  const setAudio = [];
  global.UI = {
    api: { setAudio: (p) => setAudio.push(p), phoneBtPick: () => {}, setPhone: () => {} },
    switch: (cb, o) => { const s = { kind: 'switch', label: o && o.label, on: null, cb, set(v) { s.on = v; }, disable() {} }; made.push(s); return s; },
    row: (label, hint, kids) => node('row', label, hint, kids),
    el: (tag, attrs, kids) => node(tag, '', '', kids),
    card: (title, kids) => node('card', title, '', kids),
    select: () => ({ options() {}, set() {} }),
    segmented: () => ({ el: node('seg'), set() {} }),
    isPhone: () => true,
  };
  require('../ui-nowplaying.js');
  const findRow = (root, label) => {
    if (root.kind === 'row' && root.label === label) return root;
    for (const k of root.kids || []) { const f = k && findRow(k, label); if (f) return f; }
    return null;
  };
  for (const [name, make] of [['mediaControlsRow', () => UI.mediaControlsRow()], ['phoneAudioCard', () => UI.phoneAudioCard()]]) {
    made.length = 0;
    const c = make();
    const kids = c.el.kids;
    const media = kids.findIndex((k) => k.label === 'Media controls on the Phone page');
    const one = kids.findIndex((k) => k.label === 'Play one at a time');
    assert.ok(media >= 0 && one === media + 1, `${name}: Play one at a time right after Media controls on the Phone page`);
    const row = kids[one];
    assert.strictEqual(row.hint, 'Pressing Play on the Phone page pauses whatever else is playing on the phone.');
    const sw = made.find((s) => s.label === 'Play one at a time');
    const base = { btAudio: null, phone: { connected: { name: 'Pixel' } } };
    c.update({ ...base, audio: { phoneMedia: true } });
    assert.strictEqual(row.hidden, false, `${name}: shown while media controls are on`);
    assert.strictEqual(sw.on, false, `${name}: missing playOne shows off`);
    c.update({ ...base, audio: { phoneMedia: true, playOne: true } });
    assert.strictEqual(sw.on, true);
    c.update({ ...base, audio: { phoneMedia: false, playOne: true } });
    assert.strictEqual(row.hidden, true, `${name}: hidden while media controls are off`);
    setAudio.length = 0;
    sw.cb(true);
    assert.deepStrictEqual(setAudio, [{ playOne: true }], `${name}: the switch saves playOne`);
    assert.ok(findRow(c.el, 'Play one at a time'));
  }
}

console.log('play-one: passed');
