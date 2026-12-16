// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The iPhone's pairing lifetime, pinned in the production text: a welcome writes a saved pairing
// back only while the record it started from is still the saved one, a Forget retires the record
// before it returns, a refusal retires only its exact record and never the incoming session, and
// ending one phone leaves another's resume window alone. A static source check: there is no iOS
// unit-test target here, and a headless run of Link or Peer needs the app's sockets, Keychain and
// UI. The decisions themselves run in ios/test/pair-commit.swift; the held-queue Unlock races run
// in ios/test/unlock-forget.swift.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const PEER = read('ios/TwinDesk/Core/Peer.swift');
const LINK = read('ios/TwinDesk/Core/Link.swift');
const STORE = read('ios/TwinDesk/Core/Store.swift');
const CORE = read('ios/TwinDesk/Core/Core.swift');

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

function count(text, re) { return (text.match(re) || []).length; }

// ---- A person's Forget ends every direction; a refused token only the refused one ----

const forget = declaration(PEER, '    func forget(_ id: String) {');
assert.match(forget, /end\(id, \.forgotten\)/, 'a person\'s Forget ends both saved directions');

const refused = declaration(PEER, '    func linkRefused(_ host: Computer) {');
assert.match(refused, /end\(host\.id, \.refused, refused: PairRecord\(host\)\)/,
  'a refused token carries the exact refused record');
assert.ok(!/\.forget\(/.test(refused),
  'a refused token is not a person\'s Forget: the guest token of the other direction stays');

const end = declaration(PEER, '    private func end(_ id: String, _ what: PairEnd, refused: PairRecord? = nil) {');
assert.match(end, /if what\.ends\(resumeFor, id\) \{ resumeFor = ""; resumeUntil = \.distantPast \}/,
  'ending a pairing ends only a resume of that phone');
assert.equal(count(end, /resumeUntil =/g), 1, 'no other line ends a resume, whoever it belongs to');
assert.match(end, /if what\.ends\(waitingFor, id\) \{ waitingFor = "" \}/, 'and only a wait for that phone');
assert.match(end, /if let refused \{ _ = core\.store\.forgetHost\(refused, Self\.hostsList\) \}/,
  'a refusal removes only its exact record, synchronously');
assert.match(end, /else \{ core\.store\.forgetHost\(id, Self\.hostsList\) \}/,
  'a person\'s Forget removes the id\'s record synchronously, before it returns');
{
  const retire = end.indexOf('forgetHost(');
  const close = end.indexOf('link.forget(');
  assert.ok(retire !== -1 && retire < close, 'the record is retired before the async link close');
}
assert.match(end, /if what\.hostRecord \{ link\.forget\(id, matching: refused\) \}/,
  'the link closes only while it is on the record');
assert.match(end, /guests = what\.guests\(guests, id\)/,
  'the guest token is kept or dropped by PairEnd, not by the id alone');
assert.ok(!/disconnect\(\)/.test(end) || /what\.guestRecord/.test(end),
  'a refusal never disconnects an incoming session that authenticated on its own');

// ---- A disconnect clears only its own resume window and ends a host session now ----

const disconnect = declaration(PEER, '    func disconnect() {');
assert.match(disconnect, /if resumeFor\.isEmpty \|\| resumeFor == peerId \{ resumeFor = ""; resumeUntil = \.distantPast \}/,
  'ending B leaves A\'s resume window alone');
assert.equal(count(disconnect, /resumeUntil =/g), 1, 'no other line clears a resume');
{
  const clearWs = disconnect.indexOf('hostWs = nil');
  const closeWs = disconnect.indexOf('w.close()');
  const done = disconnect.indexOf('ended()');
  assert.ok(clearWs !== -1 && clearWs < closeWs && closeWs < done,
    'the host session stops owning messages before its socket closes');
}

// ---- A welcome that outlived its pairing writes nothing back, in either direction ----

const welcome = declaration(PEER, '    func linkWelcome(_ host: Computer, _ m: JSON) {');
{
  const guardAt = welcome.indexOf('PairRecord.allows(record');
  const reverseAt = welcome.indexOf('whileSaved(record');
  const guestWrite = welcome.indexOf('g[host.id] =');
  const sendToken = welcome.indexOf('peer.rev');
  assert.ok(guardAt !== -1, 'the guest welcome rechecks the saved pairing');
  assert.ok(guestWrite !== -1 && reverseAt !== -1 && guardAt < reverseAt && guestWrite < reverseAt && reverseAt < sendToken,
    'the reverse token is written under the store lock, only while the exact pairing is saved, and sent after');
}

// ---- Link: the commit guard, and the refusal callback ----

const connect = declaration(LINK, '    func connect(_ h: Computer, force: Bool = false, ble: Bool = false, automatic: Bool = false) {');
assert.match(connect, /startedPair = PairRecord\(self\.host\)/,
  'a session keeps the record the person chose, not what the store says when the dial runs');

const pairOk = declaration(LINK, '    private func onPairOk(_ m: JSON) {');
assert.match(pairOk, /startedPair = PairRecord\(store\.host\(id, list\)\)/,
  'a pairing commits from the record it made, or the one a QR pairing replaces');

const onWelcome = declaration(LINK, '    private func onWelcome(_ m: JSON) {');
const elseAt = onWelcome.indexOf('} else {');
assert.ok(elseAt !== -1, 'onWelcome still has the non-Mac/peer branch');
const branch = onWelcome.slice(elseAt, onWelcome.indexOf('\n        }', elseAt + 1));
assert.match(branch, /store\.commitWelcome\([^\n]*from: startedPair\)/,
  'the branch commits only while the starting record is still saved');
assert.ok(!/store\.putHost\(/.test(branch), 'the branch writes nothing straight to the store, past that check');

const refuse = declaration(LINK, '    private func refuseWelcome() {');
assert.match(refuse, /lastCode = "local"/, 'a refused welcome is a local end');
assert.match(refuse, /ws\?\.cancel\(/, 'a refused welcome closes its socket');
assert.match(refuse, /onClose\(nil\)/, 'a refused welcome runs the close path');

const onError = declaration(LINK, '    private func onError(_ m: JSON) {');
assert.match(onError, /if let h = host \{ events\?\.linkRefused\(h\) \}/,
  'a refused token reports the host, not a bare store removal');

const linkForget = declaration(LINK, '    func forget(_ id: String, matching refused: PairRecord? = nil) {');
assert.match(linkForget, /let onIt = refused == nil \|\| \(self\.host\.flatMap \{ PairRecord\(\$0\) \}\) == refused/,
  'a refusal closes only a link still on its exact record');
assert.match(linkForget, /_ = self\.store\.forgetHost\(refused, self\.list\)/,
  'a refusal removes only its exact record');

// ---- Store: one successful read and the real write result ----

const commit = declaration(STORE, '    func commitWelcome(_ h: Computer, _ list: String = "hosts", from started: PairRecord?) -> Bool {');
assert.equal(count(commit, /readHostsOrNil\(/g), 1, 'commitWelcome reads once');
assert.ok(!/readHosts\(/.test(commit), 'no second read that could come back empty');
assert.match(commit, /guard let hosts = readHostsOrNil\(list\) else \{ return false \}/,
  'a failed read refuses instead of writing');
assert.match(commit, /return putHostLocked\(h, list, hosts: hosts\)/,
  'the real write result is returned, not true');
assert.match(commit, /PairRecord\.allows\(started, saved:/, 'the commit guard stays');

const putLocked = declaration(STORE, '    private func putHostLocked(_ h: Computer, _ list: String, newPairing: Bool = false, hosts: \[Computer\]) -> Bool {');
assert.ok(!/readHosts/.test(putLocked), 'putHostLocked writes the snapshot it was given, never a fresh read');
assert.match(putLocked, /return writeHosts\(/, 'it returns the write result');

const forgetHost = declaration(STORE, '    func forgetHost(_ id: String, _ list: String = "hosts") {');
assert.match(forgetHost, /if let hosts = readHostsOrNil\(list\)/, 'a failed read never drops the other computers');

const forgetExact = declaration(STORE, '    func forgetHost(_ record: PairRecord, _ list: String = "hosts") -> Bool {');
assert.match(forgetExact, /PairRecord\(id: \$0\.id, fp: \$0\.fp, token: \$0\.token\)[^\n]*== record/,
  'a refusal compares id, certificate and token under the lock');
assert.match(forgetExact, /guard let hosts = readHostsOrNil\(list\)/, 'the exact removal needs a successful read');
assert.match(forgetExact, /writeHosts\(hosts\.filter/, 'it writes from that one snapshot');
assert.match(forgetExact, /forgetDefaults\(record\.id, list\)/, 'only the removed record\'s defaults go');

const whileSaved = declaration(STORE, '    func whileSaved(_ record: PairRecord, _ list: String = "hosts", _ write: \(\) -> Void\) -> Bool {');
assert.match(whileSaved, /== record else \{ return false \}/, 'the reverse write needs the exact saved record');
assert.match(whileSaved, /write\(\)/, 'and runs the reverse write only then');

const defaults = declaration(STORE, '    private func forgetDefaults(_ id: String, _ list: String) {');
assert.match(defaults, /d\.removeObject\(forKey: Unlock\.preferenceKey\(id\)\)/,
  'every Forget route clears the unlock pointer kept by id');

// ---- Core: a synchronous Forget, and a refusal that retires only its record ----

const coreForget = declaration(CORE, '    func forget(_ id: String) {');
{
  const local = coreForget.indexOf('forgetLocal(id)');
  const retire = coreForget.indexOf('store.forgetHost(id)');
  const close = coreForget.indexOf('link.forget(id)');
  assert.ok(local !== -1 && retire !== -1 && close !== -1 && local < retire && retire < close,
    'the record is gone before Forget returns, after the state it names');
}

const coreRefused = declaration(CORE, '    func linkRefused(_ host: Computer) {');
{
  const key = coreRefused.indexOf('Unlock.preferenceKey');
  const retire = coreRefused.indexOf('store.forgetHost(record)');
  const cleanup = coreRefused.indexOf('forgetLocal(host.id, unlockKey: key)');
  assert.ok(key !== -1 && retire !== -1 && cleanup !== -1 && key < retire && retire < cleanup,
    'the saved key is read, the exact record retired, and only then cleaned up');
  assert.match(coreRefused, /guard self\.store\.forgetHost\(record\) else \{ return \}/,
    'a replacement that took the id keeps its unlock state and waiting files');
}

console.log('ios pairing lifetime: ok');
