// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The iPhone's pairing lifetime, pinned in the production text: a welcome writes a saved pairing
// back only while the record it started from is still the saved one, and a refused token ends only
// the direction that was refused while a person's Forget ends both and any resume. A static source
// check: there is no iOS unit-test target here, and a headless run of Link or Peer needs the app's
// sockets, Keychain and UI. The decisions themselves run in ios/test/pair-commit.swift.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const PEER = read('ios/TwinDesk/Core/Peer.swift');
const LINK = read('ios/TwinDesk/Core/Link.swift');

// A Swift declaration from its anchor to the line that closes it at the given indentation.
function declaration(src, anchor, indent = '    ') {
  const start = src.indexOf(anchor);
  assert.ok(start !== -1, `no longer declares: ${anchor.trim()}`);
  const lines = src.slice(start).split('\n');
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === `${indent}}`) return lines.slice(0, i + 1).join('\n');
  }
  assert.fail(`${anchor.trim()} never closes at ${indent.length} spaces`);
}

// ---- A person's Forget ends every direction; a refused token only the refused one ----

const forget = declaration(PEER, '    func forget(_ id: String) {');
assert.match(forget, /end\(id, \.forgotten\)/,
  'a person\'s Forget ends both saved directions');

const refused = declaration(PEER, '    func linkRefused(_ host: Computer) {');
assert.match(refused, /end\(host\.id, \.refused\)/,
  'a refused token ends the refused pairing');
assert.ok(!/\.forget\(/.test(refused),
  'a refused token is not a person\'s Forget: the guest token of the other direction stays');

const end = declaration(PEER, '    private func end(_ id: String, _ what: PairEnd) {');
assert.match(end, /if what\.ends\(resumeFor, id\) \{ resumeFor = ""; resumeUntil = \.distantPast \}/,
  'ending a pairing ends only a resume of that phone');
assert.equal((end.match(/resumeUntil =/g) || []).length, 1,
  'no other line of it ends a resume, whoever it belongs to');
assert.match(end, /if what\.ends\(waitingFor, id\) \{ waitingFor = "" \}/,
  'and only a wait for that phone');
assert.match(declaration(PEER, '    func linkClosed(_ host: Computer, _ code: String?) {'), /self\.resumeFor = host\.id\n\s*if self\.resumeUntil == \.distantPast/,
  'a dropped session says which phone its resume window belongs to');
assert.match(end, /link\.forget\(id\)/,
  'ending a pairing drops the saved record and an unfinished hello through Link.forget');
assert.match(end, /guests = what\.guests\(guests, id\)/,
  'the guest token is kept or dropped by PairEnd, not by the id alone');

// ---- A welcome that outlived its pairing writes nothing back ----

const welcome = declaration(PEER, '    func linkWelcome(_ host: Computer, _ m: JSON) {');
const guardAt = welcome.indexOf('PairRecord.allows(PairRecord(host)');
const guestWrite = welcome.indexOf('g[host.id] =');
assert.ok(guardAt !== -1, 'the guest welcome rechecks the saved pairing');
assert.ok(guestWrite !== -1, 'the guest welcome still issues its token');
assert.ok(guardAt < guestWrite,
  'the saved pairing is checked before the guest token is written back');

// ---- Link commits a welcome only from the record the connection started from ----

const connect = declaration(LINK, '    func connect(_ h: Computer, force: Bool = false, ble: Bool = false, automatic: Bool = false) {');
assert.match(connect, /startedPair = PairRecord\(self\.host\)/,
  'a session keeps the record the person chose, not what the store says when the dial runs');

const pairOk = declaration(LINK, '    private func onPairOk(_ m: JSON) {');
assert.match(pairOk, /startedPair = PairRecord\(store\.host\(id, list\)\)/,
  'a pairing commits from the record it made, or the one a QR pairing replaces');

const onWelcome = declaration(LINK, '    private func onWelcome(_ m: JSON) {');
const elseAt = onWelcome.indexOf('} else {');
assert.ok(elseAt !== -1, 'onWelcome still has the non-Mac/peer branch');
const elseEnd = onWelcome.indexOf('\n        }', elseAt + 1);
const branch = onWelcome.slice(elseAt, elseEnd === -1 ? undefined : elseEnd);
assert.match(branch, /store\.commitWelcome\([^\n]*from: startedPair\)/,
  'the branch commits only while the starting record is still saved');
assert.ok(!/store\.putHost\(/.test(branch),
  'the branch writes nothing straight to the store, past that check');

const refuse = declaration(LINK, '    private func refuseWelcome() {');
assert.match(refuse, /lastCode = "local"/, 'a refused welcome is a local end');
assert.match(refuse, /ws\?\.cancel\(/, 'a refused welcome closes its socket');
assert.match(refuse, /onClose\(nil\)/, 'a refused welcome runs the close path');

console.log('ios pairing lifetime: ok');
