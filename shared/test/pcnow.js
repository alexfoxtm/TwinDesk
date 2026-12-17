// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/pcnow.js: what plays on the computer, for the phone. Read only while the phone asks
// (pc.media.want), sent on change (pc.media, or {none}), controls go to the player, nothing to a
// computer peer, reading stops when the phone goes.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const P = require('../protocol.js');
const { PcNow } = require('../pcnow.js');

const server = new EventEmitter();
server.current = { os: P.OS.ANDROID };
const sent = [];
server.sendToClient = (m) => sent.push(m);
const keys = [];
const n = new PcNow({ server, key: (k) => keys.push(k), platform: 'none' });
const media = n.media;
let actives = [];
media.active = (on) => actives.push(!!on);

server.emit(`t:${P.T.PC_MEDIA_WANT}`, { on: true }, server.current);
assert.deepStrictEqual(actives, [true], 'asked: reading starts');
assert.deepStrictEqual(sent.pop(), { t: P.T.PC_MEDIA, none: true }, 'nothing playing yet: none');

// A player may accept commands even when it reports no title. Record the Mac stream in memory.
const transport = ['previous', 'toggle', 'next'];
const writes = [];
media.proc = { stdin: { write: (line) => writes.push(line) } };
for (const a of transport) server.emit(`t:${P.T.PC_MEDIA_CTL}`, { a }, server.current);
media.proc = null;
assert.deepStrictEqual(writes, ['previous\n', 'toggle\n', 'next\n']);

// Galaxy source guard: follow the host check through the Play tab to Compose's click target.
const page = fs.readFileSync(path.join(__dirname, '../../android/app/src/main/java/com/twindesk/android/MediaPage.kt'), 'utf8');
const play = page.match(/private fun PlayTab\([\s\S]*?^}/m)[0];
assert.match(play, /^\s*val connected = core\.host != null\s*$/m);
const afterTimeline = play.split(/\bif\s*\(\s*connected\s*&&\s*now\?\.timeline\s*!=\s*null\s*\)\s*PlaybackTime\s*\([^)]*\)/)[1];
// Match the bare Row and its body, allowing one level of braces for button callbacks.
const row = afterTimeline?.match(/^\s*Row\s*\([^{]*\)\s*\{((?:[^{}]|\{[^{}]*})*)}/);
assert.ok(row, 'the transport Row must follow the conditional timeline unconditionally');
const buttons = row[1].matchAll(/^\s*RoundButton\s*\([^{]*?,\s*connected\s*,\s*big\s*=\s*\w+\s*\)\s*\{\s*m\.control\("(\w+)"\)\s*}/gm);
assert.deepStrictEqual(Array.from(buttons, b => b[1]), transport, 'each transport button needs only a connected host');
assert.match(row[1], /^\s*RoundButton\(\s*Ico\.next,\s*tr\("Next track"\),/m, 'Next needs a localized track description');
const round = page.match(/private fun RoundButton\([\s\S]*?^}/m)[0];
assert.match(round, /\.clickable\(enabled = enabled, role = Role\.Button, onClick = onClick\)/);
assert.match(round, /\bIcon\(icon,\s*label,/);

media.now = { title: 'On & On', artist: 'Cartoon', album: '', app: 'Firefox', playing: true };
media.emit('change');
assert.deepStrictEqual(sent.pop(), { t: P.T.PC_MEDIA, title: 'On & On', artist: 'Cartoon', album: '', app: 'Firefox', playing: true, art: '' }, 'the first one carries the artwork (none here)');

media._set({ ...media.state(), position: 125, duration: 120, rate: 2 }, '');
const timeline = sent.pop();
assert.strictEqual(timeline.position, 120, 'elapsed time is capped at the track duration');
assert.strictEqual(timeline.duration, 120, 'timing reaches the subscribed phone');
assert.strictEqual(timeline.rate, 2, 'the reported rate reaches the phone');
media._set({ ...media.state(), position: -1 }, '');
const unavailable = sent.pop();
assert.ok(!('position' in unavailable) && !('duration' in unavailable), 'invalid timing does not hide the track or report zero');
assert.strictEqual(unavailable.title, 'On & On');

const did = [];
media.do = (a) => did.push(a);
server.emit(`t:${P.T.PC_MEDIA_CTL}`, { a: 'prev' }, server.current);
server.emit(`t:${P.T.PC_MEDIA_CTL}`, { a: 'toggle' }, server.current);
server.emit(`t:${P.T.PC_MEDIA_CTL}`, { a: 'rm -rf' }, server.current);
assert.deepStrictEqual(did, ['previous', 'toggle'], 'only known controls, prev as previous');

// A carried ws that is not the live socket (a replaced or resumed session's old one): no key, no want.
const socket = {};
const foreign = {};
server.current = { os: P.OS.ANDROID, ws: socket };
server.emit(`t:${P.T.PC_MEDIA_CTL}`, { a: 'next' }, server.current, foreign);
assert.deepStrictEqual(did, ['previous', 'toggle'], 'a carried ws that is not the current socket presses no media key');
server.emit(`t:${P.T.PC_MEDIA_WANT}`, { on: false }, server.current, foreign);
assert.strictEqual(n.want, true, 'a carried ws that is not the current socket does not set want');
assert.deepStrictEqual(actives, [true], 'and does not stop reading');

const pc = { os: 'win' };
server.emit(`t:${P.T.PC_MEDIA_CTL}`, { a: 'next' }, pc);
assert.deepStrictEqual(did, ['previous', 'toggle'], 'a computer peer controls nothing');

server.emit('closed', server.current);
assert.deepStrictEqual(actives, [true, false], 'the phone went: reading stops');
media.emit('change');
assert.strictEqual(sent.length, 0, 'not asked: nothing sent');

console.log('pcnow ok');
