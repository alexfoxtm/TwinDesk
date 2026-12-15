// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Overview's computer controls stay readable at any width and text size: the row of Lock,
// Sleep and Focus tries side by side first, then falls back to a column instead of squeezing
// every label to an ellipsis (the Duo's cover display or two-column Home, a large Dynamic Type).
// Each control is offered only by the capability it acts on, the same in both choices.
// The reviewed text is pinned rather than scanned for gates and rejected shapes: comments are
// blanked and whitespace is collapsed outside string literals, so re-wrapping or re-commenting
// passes and any code change fails. Text check only: it proves no layout, device, Dynamic Type
// size or VoiceOver behavior. Outside coverage: the Overview shows the card only when connected
// and the computer offers volume or lock (HomeView.swift:28); that outer condition is not
// checked here.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const src = fs.readFileSync(path.join(ROOT, 'ios/TwinDesk/UI/HomeView.swift'), 'utf8');

// Blank every comment and collapse each whitespace run to one space, outside string literals,
// so the reviewed text below does not depend on wrapping or comments.
function normalize(text) {
  let out = '';
  let quote = null;
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (quote) {
      out += c;
      if (c === '\\') { out += text[i + 1] ?? ''; i += 2; continue; }
      if (c === quote) quote = null;
      i += 1; continue;
    }
    if (c === '"' || c === "'") { quote = c; out += c; i += 1; continue; }
    if (c === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i);
      out += ' ';
      i = nl === -1 ? text.length : nl;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      out += ' ';
      i = close === -1 ? text.length : close + 2;
      continue;
    }
    out += c;
    i += 1;
  }
  return out.replace(/\s+/g, ' ').trim();
}

const whole = normalize(src);

const CARD_OPENING = 'private var controls: some View { VStack(alignment: .leading, spacing: 14) {';
// The exact tail of the card: the row first, the column as its fallback, both drawing the same
// group, sized small, inside the glass card.
const WRAPPER = 'ViewThatFits(in: .horizontal) { HStack(spacing: 10) { controlButtons } VStack(alignment: .leading, spacing: 8) { controlButtons } } .controlSize(.small) } .glassCard() }';
const VSTACK = 'VStack(alignment: .leading, spacing: 14) {';
const FIT = 'ViewThatFits(in: .horizontal) {';
// The reviewed group as one text: three controls, each behind its own capability gate, one
// button each, Focus toggling the state it shows. Update it only after reviewing a change.
const GROUP =
  '@ViewBuilder private var controlButtons: some View { '
  + 'if core.dev.can.contains(.lock) { Button { core.dev.act("lock") } label: { Label(tr("Lock"), systemImage: "lock.fill") }.secondaryButton() } '
  + 'if core.dev.can.contains(.sleep) { Button { core.dev.act("sleep") } label: { Label(tr("Sleep"), systemImage: "moon.fill") }.secondaryButton() } '
  + 'if core.dev.can.contains(.dnd) { Button { core.dev.act("dnd", ["on": !(core.dev.dnd ?? false)]) } label: { Label(tr("Focus"), systemImage: core.dev.dnd == true ? "moon.circle.fill" : "moon.circle") }.secondaryButton() } }';

// Fail with the first difference and its neighbourhood instead of two long strings.
function same(actual, expected, what) {
  if (actual === expected) return;
  let at = 0;
  while (at < actual.length && at < expected.length && actual[at] === expected[at]) at += 1;
  const from = Math.max(0, at - 40);
  assert.fail(`${what} is not the reviewed text (first difference at ${at}):\n`
    + `  reviewed …${expected.slice(from, at + 40)}…\n`
    + `  source   …${actual.slice(from, at + 40)}…`);
}

const cardAt = whole.indexOf('private var controls: some View');
const groupAt = whole.indexOf('@ViewBuilder private var controlButtons');
const afterAt = whole.indexOf('private func sendPhotos');
assert.ok(cardAt !== -1 && groupAt > cardAt && afterAt > groupAt,
  'HomeView controls card and controlButtons group not found');
const card = whole.slice(cardAt, groupAt).trim();
const group = whole.slice(groupAt, afterAt).trim();

// The card opens on its VStack: nothing comes before it, not even a statement.
same(card.slice(0, CARD_OPENING.length), CARD_OPENING, 'the controls card opening');

// And it ends on the fitting wrapper through .glassCard(): no gate or extra view wraps it.
assert.ok(card.endsWith(WRAPPER),
  'the controls card must end on the fitting wrapper through .glassCard(), found:\n  …' + card.slice(-160));

// ViewThatFits is a direct child of the card's VStack: counted from that VStack's opening brace,
// the VStack is depth 1 and the fitting wrapper's body is depth 2.
const vAt = card.indexOf(VSTACK);
const fAt = card.indexOf(FIT, Math.max(vAt, 0));
assert.ok(vAt !== -1 && fAt > vAt, 'the fitting wrapper is not inside the controls VStack');
let depth = 0;
for (let i = vAt; i < fAt + FIT.length; i += 1) {
  if (card[i] === '{') depth += 1;
  else if (card[i] === '}') depth -= 1;
}
assert.strictEqual(depth, 2, 'ViewThatFits must sit at depth 2, directly in the controls VStack');

// The group is drawn by both choices and defined once: three appearances in all.
assert.strictEqual(((card + ' ' + group).match(/controlButtons/g) || []).length, 3,
  'controlButtons appears three times: the row, the column, and its one definition');

// The fallback follows the space, not a device: the iPad gets the same rule and keeps its row
// whenever it fits.
assert.ok(!/UIDevice|userInterfaceIdiom|horizontalSizeClass/.test(card),
  'the control row must not be gated on a device idiom');

// The group itself is the reviewed text: the gates, their buttons, labels, actions and the
// Focus toggle cannot change, be nested, disabled, hidden or wrapped without failing here.
same(group, GROUP, 'the controlButtons group');

console.log('ios-home-control-row: the controls card and its reviewed button group are unchanged');
