// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Every media transport control names itself for a screen reader: VoiceOver on iOS (the media
// card, the Media page, the Deck media tile), TalkBack on the Android Deck tile, and the TV's
// volume buttons. A static source check: neither platform needs a device to prove a name exists.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// iOS: each transport Button chains .accessibilityLabel(tr(…)) before the next one, and the
// play/pause label names both states.
let iosButtons = 0;
for (const rel of ['ios/TwinDesk/UI/HomeView.swift', 'ios/TwinDesk/UI/Pages.swift', 'ios/TwinDesk/UI/DeckView.swift']) {
  const src = read(rel);
  const re = /Button \{ core\.media\.ctl\("(prev|toggle|next)"\)/g;
  let m;
  while ((m = re.exec(src))) {
    iosButtons++;
    const next = src.indexOf('Button { core.media.ctl(', m.index + m[0].length);
    const button = src.slice(m.index, next === -1 ? m.index + 400 : next);
    assert.match(button, /\.accessibilityLabel\(tr\(/, `${rel}: the ${m[1]} transport button has no translated accessibility label`);
    if (m[1] === 'toggle') {
      assert.match(button, /"Pause"/, `${rel}: the play/pause label never says Pause`);
      assert.match(button, /"Play"/, `${rel}: the play/pause label never says Play`);
    }
  }
}
assert.strictEqual(iosButtons, 9, `iOS transport buttons checked: ${iosButtons}`);

// iOS Deck media tile: each transport button does its own action, so the tile must not fold
// them into one combined VoiceOver control whose name would promise Previous/Next that its
// tap cannot perform (the tile tap only toggles).
const deckView = read('ios/TwinDesk/UI/DeckView.swift');
const tileStart = deckView.indexOf('struct DeckTile: View');
const tileEnd = deckView.indexOf('struct DeckWidget: View');
assert.ok(tileStart !== -1 && tileEnd > tileStart, 'the iOS Deck tile was not found');
const tile = deckView.slice(tileStart, tileEnd);
const mediaBig = tile.match(/let mediaBig = ([^\n]+)/);
assert.ok(mediaBig, 'the iOS Deck tile does not mark the large media tile');
assert.match(mediaBig[1], /"widget"/, 'mediaBig does not test for a widget tile');
assert.match(mediaBig[1], /"media"/, 'mediaBig does not test for the media widget');
assert.match(mediaBig[1], /w > 1 \|\| h > 1/, 'mediaBig does not test for the large tile');
assert.match(tile, /\.accessibilityElement\(children: mediaBig \? \.contain : \.combine\)/, 'the large media tile is combined into one VoiceOver control');

// Android: the Deck media tile's helper hands the label to TapTarget, which puts it on the
// clickable box, and each of its three calls passes a localized one.
const deck = read('android/app/src/main/java/com/twindesk/android/Deck.kt');
const btn = deck.match(/val btn = @Composable \{ icon: String, act: String, label: String, size: Dp ->([\s\S]*?)\n            \}/);
assert.ok(btn, 'the Deck media tile transport helper was not found');
assert.match(btn[1], /TapTarget\([\s\S]*?\blabel = label|\.semantics \{ contentDescription = label \}/, 'the transport box carries no content description');
const tapStart = deck.indexOf('private fun TapTarget(');
const tapEnd = deck.indexOf('\n@Composable', tapStart);
assert.ok(tapStart !== -1 && tapEnd > tapStart, 'the TapTarget helper was not found');
assert.match(deck.slice(tapStart, tapEnd), /if \(label != null\)[\s\S]*?contentDescription = label/, 'TapTarget drops the content description');
assert.match(deck, /btn\("prev", "prev", tr\("Previous"\), 20\.dp\)/, 'Previous is not named');
assert.match(deck, /btn\(if \(playing\) "pause" else "play", "toggle", if \(playing\) tr\("Pause"\) else tr\("Play"\), 26\.dp\)/, 'Play/pause is not named for both states');
assert.match(deck, /btn\("next", "next", tr\("Next track"\), 20\.dp\)/, 'Next is not named');

// Android TV: the Sound page's − / + buttons are spoken as words, not punctuation.
const tv = read('android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt');
assert.match(tv, /description\?\.let \{ contentDescription = it \}/, 'the TV button helper drops its description');
assert.match(tv, /button\("−", "vol-", "Volume down"\)/, 'the TV volume-down button has no description');
assert.match(tv, /button\("\+", "vol\+", "Volume up"\)/, 'the TV volume-up button has no description');

console.log('a11y-transport-labels: ok');
