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
const UNLOCK = read('ios/TwinDesk/Core/Unlock.swift');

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
assert.match(end, /if what\.ends\(resume\.owner, id\) \{ resume\.close\(\) \}/,
  'ending a pairing ends only a resume of that phone');
assert.equal(count(end, /resume\.close\(\)/g), 1, 'no other line ends a resume, whoever it belongs to');
assert.match(end, /if what\.ends\(waitingFor, id\) \{ waitingFor = "" \}/, 'and only a wait for that phone');
assert.match(end, /if let refused \{ _ = core\.store\.forgetHost\(refused, Self\.hostsList\) \}/,
  'a refusal removes only its exact record, synchronously');
assert.match(end, /else if !core\.store\.forgetHost\(id, Self\.hostsList\) \{ message = tr\("The operation failed"\) \}/,
  'a person\'s Forget removes the id\'s record synchronously, and says when it could not');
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
assert.match(disconnect, /if resume\.owner\.isEmpty \|\| resume\.owner == peerId \{ resume\.close\(\) \}/,
  'ending B leaves A\'s resume window alone');
assert.equal(count(disconnect, /resume\.close\(\)/g), 1, 'no other line clears a resume');
assert.match(declaration(PEER, '    func linkClosed(_ host: Computer, _ code: String?) {'),
  /self\.resume\.isOpen\(host\.id, at: Date\(\)\)/,
  'the delayed resume checks the window\'s owner, not only its deadline');
// Phones switched off: the window of a phone that never got a session is not peerId's, so the
// switch closes it itself, and the delayed dial asks the switch again.
assert.match(declaration(PEER, '    func set(_ k: String, _ v: Bool) {'),
  /if k == "peer\.on" && !v \{ resume\.close\(\); waitingFor = ""; disconnect\(\);/, 'switching Phones off ends every resume');
assert.match(declaration(PEER, '    func linkClosed(_ host: Computer, _ code: String?) {'),
  /guard self\.on, self\.resume\.isOpen/, 'and a delayed dial does nothing while it is off');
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
  const resumeAt = welcome.indexOf('self.resume.owner.isEmpty || self.resume.owner == host.id');
  const reverseAt = welcome.indexOf('whileSaved(record');
  const guestWrite = welcome.indexOf('g[host.id] =');
  const sendToken = welcome.indexOf('peer.rev');
  assert.ok(guardAt !== -1, 'the guest welcome rechecks the saved pairing');
  assert.ok(resumeAt !== -1 && resumeAt < guestWrite, 'and ends only its own resume before issuing a token');
  assert.ok(guestWrite !== -1 && reverseAt !== -1 && guardAt < reverseAt && guestWrite < reverseAt && reverseAt < sendToken,
    'the reverse token is written under the store lock, only while the exact pairing is saved, and sent after');
}

// ---- Link: the commit guard, and the refusal callback ----

const connect = declaration(LINK, '    func connect(_ h: Computer, force: Bool = false, ble: Bool = false, automatic: Bool = false) {');
assert.match(connect, /startedPair = PairRecord\(self\.host\)/,
  'a session keeps the record the person chose, not what the store says when the dial runs');

const pairOk = declaration(LINK, '    private func onPairOk(_ m: JSON) {');
assert.match(pairOk, /if let saved = store\.putHost\(findable\(h\), list, newPairing: true\)/,
  'a pairing uses the record it wrote, not a second read');
assert.match(pairOk, /startedPair = PairRecord\(h\)/,
  'a pairing commits from the record it made');
assert.equal(count(pairOk, /store\.host\(/g), 1,
  'the only saved-record read left is the tailnet pairing it replaces');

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
assert.match(commit, /lock\.lock\(\); defer \{ lock\.unlock\(\) \}\n\s+guard let hosts = readHostsOrNil/,
  'the read, the decision and the write are under the store lock');
assert.match(commit, /return putHostLocked\(h, list, hosts: hosts\) != nil/,
  'the real write result is returned, not true');
assert.match(commit, /guard PairRecord\.allows\(started, saved:/, 'the commit guard is the check itself, not `true ||` it');

// Every read goes through the one place that leaves ended pairings out (ios/test/store-welcome.swift
// runs it): only that place and the two Forgets may see what the Keychain really holds.
assert.equal(count(STORE, /keychainHosts\(/g), 4, 'no other route reads past an ended pairing');

const putLocked = declaration(STORE, '    private func putHostLocked(_ h: Computer, _ list: String, newPairing: Bool = false, hosts: \[Computer\]) -> Computer? {');
assert.ok(!/readHosts/.test(putLocked), 'putHostLocked writes the snapshot it was given, never a fresh read');
assert.match(putLocked, /guard !isEnded\(h\), writeHosts\(/, 'it never saves an ended pairing, and returns nil when the write fails');
assert.match(putLocked, /return saved/, 'and the record it wrote');

const forgetHost = declaration(STORE, '    func forgetHost(_ id: String, _ list: String = "hosts") -> Bool {');
assert.match(forgetHost, /guard let hosts = keychainHosts\(list\) else \{/,
  'a failed read never drops the other computers');
assert.match(forgetHost, /ended\.formUnion\(/, 'the records are ended in memory before the write');
assert.match(forgetHost, /if ok \{ ending\.remove\(endKey\(id, list\)\) \} else \{ ending\.insert\(endKey\(id, list\)\) \}/,
  'a removal that is not saved is retried and said, until it is');

const forgetExact = declaration(STORE, '    func forgetHost(_ record: PairRecord, _ list: String = "hosts") -> Bool {');
assert.match(forgetExact, /PairRecord\(id: \$0\.id, fp: \$0\.fp, token: \$0\.token\)[^\n]*== record/,
  'a refusal compares id, certificate and token under the lock');
assert.ok(forgetExact.indexOf('ended.insert(record)') < forgetExact.indexOf('guard let hosts = keychainHosts'),
  'the refused record is ended in memory before the disk is read');
assert.match(forgetExact, /guard let hosts = keychainHosts\(list\)/, 'the exact removal needs a successful read');
assert.match(forgetExact, /writeHosts\(hosts\.filter/, 'it writes from that one snapshot');
assert.match(forgetExact, /forgetDefaults\(record\.id, list\)/, 'only the removed record\'s defaults go');

const whileSaved = declaration(STORE, '    func whileSaved(_ record: PairRecord, _ list: String = "hosts", _ write: \(\) -> Void\) -> Bool {');
assert.match(whileSaved, /== record else \{ return false \}/, 'the reverse write needs the exact saved record');
assert.match(whileSaved, /readHostsOrNil\(list\)/, 'and no ended pairing writes it: this read leaves them out');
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
  assert.match(coreForget, /store\.forgetHost\(id\)/,
    'a removal that could not be saved is said');
  // Link.forget always ends in refresh(), so a message set in forget would be wiped at once.
  const refresh = declaration(CORE, '    private func refresh() {');
  assert.match(refresh, /self\.store\.hosts\(\)[\s\S]*self\.message = l\.message\n[\s\S]*let unsaved = self\.store\.forgetUnsaved\(\)[\s\S]*self\.forgetUnsaved = unsaved/,
    'an unsaved Forget is looked up on every refresh, after the read that retries it, apart from the link\'s message');
  assert.match(CORE, /@Published private\(set\) var forgetUnsaved\b/, 'the page is drawn again when it changes');
  assert.match(CORE, /store\.onForgetUnsaved = \{ \[weak self\] in self\?\.refresh\(\) \}/,
    'a removal saved by any read, Discovery\'s too, takes the line away');
  // Drawn outside Hero, which says nothing while connected, connecting or pairing.
  const home = fs.readFileSync(path.join(ROOT, 'ios/TwinDesk/UI/HomeView.swift'), 'utf8');
  const page = declaration(home, 'struct ConnectionView: View {');
  assert.match(page, /\n            if core\.forgetUnsaved \{\n                Label\(/, 'and said on the Connection page whatever the session is');
}

const coreRefused = declaration(CORE, '    func linkRefused(_ host: Computer) {');
{
  const key = coreRefused.indexOf('Unlock.preferenceKey');
  const run = coreRefused.indexOf('PairRefusal.run(record');
  const retire = coreRefused.indexOf('retire: { self.store.forgetHost($0) }');
  const saved = coreRefused.indexOf('saved: { self.store.hostsRead()');
  const cleanup = coreRefused.indexOf('cleanup: {');
  const local = coreRefused.indexOf('self.forgetLocal(host.id, unlockKey: key, unlockOwner:');
  assert.ok(key !== -1 && run !== -1 && retire !== -1 && saved !== -1 && cleanup !== -1 && local !== -1 &&
    key < run && run < retire && retire < saved && saved < cleanup && cleanup < local,
    'the saved key is read, the exact record retired, the id read again, and only then cleaned up');
  assert.match(coreRefused, /unlockOwner: Unlock\.owner\(fp: record\.fp, token: record\.token\)/,
    'the cleanup compares the owner, not only the id');
assert.match(coreRefused, /cancelRoute: false/,
  'a refusal does not cancel a connection being made to another computer');
}

// ---- Unlock: the saved key belongs to the pairing that made it ----

const ownerFn = declaration(UNLOCK, '    static func owner(fp: String, token: String) -> String {');
assert.match(ownerFn, /SHA256\.hash\(data: Data\("\\\(fp\)\\n\\\(token\)"\.utf8\)\)/,
  'the owner is a one-way digest of the fingerprint and token');

const keep = declaration(UNLOCK, '    private func keepOwnKey(_ host: Computer) {');
{
  const read = keep.indexOf('hostsRead("hosts")');
  const write = keep.indexOf('guard setOwner(key, adopted) else { return }');
  const same = keep.indexOf('guard owner != mine else { return }');
  const pointer = keep.indexOf('setKey(host.id, nil)');
  const files = keep.indexOf('remove(key)');
  assert.ok(read !== -1 && write !== -1 && same !== -1 && pointer !== -1 && files !== -1 &&
    read < write && write < same && same < pointer && pointer < files,
    'adopt only from a readable store and a written owner, then drop another pairing\'s key pointer first');
}

const unlockWelcome = declaration(UNLOCK, '    override func onWelcome(_ host: Computer, _ m: JSON) {');
{
  const decide = unlockWelcome.indexOf('self.keepOwnKey(host)');
  const offer = unlockWelcome.indexOf('self.hi(host.id)');
  assert.ok(decide !== -1 && offer !== -1 && decide < offer,
    'a welcome decides the saved key before it offers it');
}

const savedCase = declaration(UNLOCK, '    private func handle(_ t: String, _ m: JSON, _ host: String) {');
{
  const at = savedCase.indexOf('case "unlock.saved":');
  const owner = savedCase.indexOf('setOwner(key, Self.owner(fp: s.fp, token: s.token))', at);
  const pointer = savedCase.indexOf('setKey(host, key)', at);
  assert.ok(owner !== -1 && pointer !== -1 && owner < pointer, 'the owner is written before the pointer');
}

const forgetFn = declaration(UNLOCK, '    func forget(_ id: String, key: String? = nil, owner: String? = nil) {');
assert.match(forgetFn, /if let owner, !saved\.isEmpty, ownerOf\(saved\) != owner \{ return \}/,
  'a saved key of another pairing is never deleted');

const decline = declaration(UNLOCK, '    private func decline(_ p: Pending, _ why: String) {');
assert.match(decline, /guard current\(p\) else \{ return core\.changed\(\) \}/,
  'a decline reaches no other host');
assert.match(UNLOCK, /guard self\.pending\?\.id == p\.id, self\.run\.owns\(p\.host, p\.gen\), self\.current\(p\) else \{ return \}/,
  'nor does a failed key work send its refusal');

console.log('ios pairing lifetime: ok');
